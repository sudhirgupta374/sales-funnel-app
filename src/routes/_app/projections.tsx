import { Link, createFileRoute, useNavigate, useRouter } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { PageHead } from '../../components/PageHead.tsx'
import { Badge, ErrorBox, Field, FiltersButton, ListToolbar, Modal, matchesSearch, fmtDate, fmtMonth, fmtNum, useFeedback, useSubmit } from '../../components/ui.tsx'
import { listProjectionsFn, saveProjectionsFn, setProjectionWindowFn, updateExecutionFn } from '../../lib/api.ts'
import { OIH_LABEL, WINDOW_MODES, addMonths, oihKind, projectFrom } from '../../lib/oih.ts'
import { projectionsSearch } from '../../lib/schemas.ts'
import { useIsManager, useMeta } from '../../lib/session.ts'
import type { ProjectionList } from '../../server/services.ts'

// Projections: every active / on-hold order on one screen, per product. Made monthly, 22–25, for the next month
// (managers also on the 26th; an admin can open or close the window by hand). Only next month is typed; the rest of the
// balance is spread evenly over the execution months left. ✓ accepts a whole order; whatever nobody saved is fixed at
// the close. Feeds the OIH sheet of the Excel log.
export const Route = createFileRoute('/_app/projections')({
  ssr: true,
  validateSearch: projectionsSearch,
  loaderDeps: ({ search: { due, view, ...rest } }) => rest,
  loader: ({ deps }) => listProjectionsFn({ data: deps }),
  head: () => ({ meta: [{ title: 'Projections · Sales Funnel' }] }),
  component: Projections,
})

type Order = ProjectionList['orders'][number]
type Line = Order['lines'][number]
type Values = { nm: number; n3: number; cy: number }
const key = (o: Order, l: Line) => `${o.id}:${l.productId}`
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const mon = (k: string) => MON[Number(k.slice(5, 7)) - 1]
const dayMonth = (d: string) => `${Number(d.slice(8, 10))} ${mon(d.slice(0, 7))}`
const lakh = (packs: number, l: Line) => (packs * l.pricePerPack) / 1e5
/** Amounts on this page are shown rounded (no decimals) for a cleaner grid. */
const rupees = (v: number) => fmtNum(v, 0)
const saved = (l: Line) => l.projection === 'confirmed' || l.projection === 'manual'
// Salespeople type and read quantities in the product's unit (Kg / Ltr / m² …); they are kept in whole packs (rounded up)
const size = (l: Line) => (l.packSize > 0 ? l.packSize : 1)
const qtyOf = (packs: number, l: Line) => +(packs * size(l)).toFixed(3)
const packsOf = (qty: number, l: Line) => Math.ceil(qty / size(l) - 1e-9)

function Projections() {
  const data = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const router = useRouter()
  const meta = useMeta()
  const manager = useIsManager()
  const { toast } = useFeedback()
  const [showFilters, setShowFilters] = useState(false)
  const [edits, setEdits] = useState<Record<string, string>>({}) // typed next month, per order:product
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [execFor, setExecFor] = useState<Order | null>(null)
  const full = search.view === 'full' // every column, read-only
  const edit = data.canEdit && !full
  const [open, setOpen] = useState<Set<number>>(() => new Set(search.order ? [search.order] : edit ? data.orders.filter((o) => o.due).map((o) => o.id) : []))

  const [q, setQ] = useState('')
  const orders = (search.due ? data.orders.filter((o) => o.due) : data.orders)
    .filter((o) => matchesSearch([o.code, o.projectName, o.name, ...o.lines.map((l) => l.product)].join(' '), q))
  const due = data.orders.filter((o) => o.due)
  const set = (k: 'owner' | 'order' | 'due') => (v: string) =>
    navigate({ search: (s) => ({ ...s, [k]: v ? (k === 'due' ? true : Number(v)) : undefined }), replace: true })
  const active = [search.owner, search.order, search.due].filter((v) => v !== undefined).length

  // What a row shows: a typed next month works out the rest at once (the same rule as on saving)
  const shown = (o: Order, l: Line): Values | null => {
    const e = edits[key(o, l)]
    if (e !== undefined && e.trim() !== '') {
      const v = projectFrom(l.balancePacks, o.execStart, o.durationMonths, data.cycle, packsOf(Number(e), l))
      return v ? { nm: v.nextMonthPacks, n3: v.next3Packs, cy: v.cyPacks } : null
    }
    return l.projection === 'none' ? null : { nm: l.nextMonthPacks, n3: l.next3Packs, cy: l.cyPacks }
  }
  const problem = (o: Order, l: Line) => {
    const e = edits[key(o, l)]
    if (e === undefined || e.trim() === '') return null
    const n = Number(e)
    if (!(n >= 0)) return 'Next month must be 0 or more'
    if (packsOf(n, l) > l.balancePacks + 1e-9) return `More than the balance (${fmtNum(qtyOf(l.balancePacks, l))} ${l.unit})`
    return null
  }
  const sums = (list: Order[]) => {
    const t = { bal: 0, nm: 0, n3: 0, cy: 0, spill: 0 }
    for (const o of list) for (const l of o.lines) {
      const v = shown(o, l) ?? { nm: 0, n3: 0, cy: 0 }
      t.bal += lakh(l.balancePacks, l); t.nm += lakh(v.nm, l); t.n3 += lakh(v.n3, l); t.cy += lakh(v.cy, l)
      t.spill += lakh(Math.max(0, l.balancePacks - v.cy), l)
    }
    return t
  }
  const totals = useMemo(() => sums(orders), [orders, edits]) // eslint-disable-line react-hooks/exhaustive-deps
  const editedIn = (o: Order) => o.lines.filter((l) => edits[key(o, l)] !== undefined)
  const changedOrders = data.orders.filter((o) => editedIn(o).length)
  const isDone = (o: Order) => o.lines.every(saved)

  // One order at once: typed products are saved, the others confirm their automatic values
  const entriesFor = (o: Order) => {
    const out: Parameters<typeof saveProjectionsFn>[0]['data']['entries'] = []
    for (const l of o.lines) {
      const e = edits[key(o, l)]
      if (e !== undefined && e.trim() !== '') out.push({ opportunityId: o.id, productId: l.productId, action: 'save', nextMonthPacks: packsOf(Number(e), l) })
      else if (saved(l)) continue
      else if (l.auto) out.push({ opportunityId: o.id, productId: l.productId, action: 'confirm' })
      else throw new Error(`${o.projectName} › ${o.name} · ${l.product}: type next month, or set the execution start and duration`)
    }
    return out
  }
  const run = async (entries: Parameters<typeof saveProjectionsFn>[0]['data']['entries'], done: string, clear: Order[]) => {
    setBusy(true); setError(null)
    try {
      if (entries.length) await saveProjectionsFn({ data: { entries } })
      setEdits((x) => { const n = { ...x }; for (const o of clear) for (const l of o.lines) delete n[key(o, l)]; return n })
      toast(done)
      await router.invalidate()
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  const saveOrders = (list: Order[], done: string) => {
    try {
      const bad = list.flatMap((o) => o.lines.filter((l) => problem(o, l)).map((l) => `${o.projectName} › ${o.name} · ${l.product}: ${problem(o, l)}`))
      if (bad.length) throw new Error(bad[0])
      return run(list.flatMap(entriesFor), done, list)
    } catch (e) { setError((e as Error).message) }
  }
  const resetOrder = (o: Order) => run(o.lines.filter(saved).map((l) => ({ opportunityId: o.id, productId: l.productId, action: 'reset' as const })), 'Back to the automatic projection', [o])
  const remaining = orders.filter((o) => !isDone(o) && !editedIn(o).length && o.lines.every((l) => saved(l) || l.auto))
  const toggle = (id: number) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const setWindow = async (mode: string) => {
    try { await setProjectionWindowFn({ data: { mode: mode as never } }); toast('Projection window updated'); await router.invalidate() }
    catch (e) { toast((e as Error).message, 'error') }
  }

  const y = data.year
  const cyLabel = mon(data.cycle) === 'Dec' ? `Dec ${y}` : `${mon(data.cycle)}–Dec ${y}`
  const n3Label = `${mon(data.next3[0])}–${mon(data.next3[2])} ${data.next3[2].slice(0, 4)}`
  const today = data.today
  const nextWindow = Number(today.slice(8, 10)) < 22 ? today.slice(0, 7) : addMonths(today.slice(0, 7), 1)
  const windowInfo = data.mode === 'open' ? <><Badge text="Open" kind="good" /> opened by the admin</>
    : data.mode === 'closed' ? <><Badge text="Closed" kind="bad" /> closed by the admin</>
    : data.state === 'open' ? <><Badge text="Open" kind="good" /> until {dayMonth(data.windowTo)}</>
    : data.state === 'manager' ? <><Badge text="Managers only" kind="warn" /> today ({dayMonth(data.managerDay)})</>
    : <><Badge text="Frozen" kind="open" /> next window 22–25 {mon(nextWindow)}</>
  const byOwner = manager ? [...new Set(due.map((o) => o.ownerName))].map((n) => `${n} ${due.filter((o) => o.ownerName === n).length}`).join(' · ') : ''
  const amount = (packs: number | null, l: Line) => packs == null ? <span className="muted">–</span>
    : <><span className="packs" title={`${fmtNum(packs)} ${l.packType || 'packs'}`}>{fmtNum(qtyOf(packs, l))} <span className="unit">{l.unit}</span></span><span className="lakh">₹{rupees(lakh(packs, l))} L</span></>

  const orderAction = (o: Order) => {
    const changed = editedIn(o).length > 0
    if (!edit) return o.due ? <Badge text="Not confirmed" kind="warn" /> : <Badge text="Done" kind="good" />
    if (changed) return <button type="button" className="primary small" disabled={busy} onClick={() => saveOrders([o], 'Projection saved')}>Save ✓</button>
    if (isDone(o)) return (
      <span className="pdone"><Badge text="✓ Done" kind="good" />
        {o.lines.some((l) => l.auto) ? <button type="button" className="link small" disabled={busy} title="Go back to the automatic values" onClick={() => resetOrder(o)}>↺</button> : null}</span>
    )
    return <button type="button" className="small" disabled={busy} title="Accept these numbers for every product of this order" onClick={() => saveOrders([o], 'Confirmed')}>✓ Looks right</button>
  }

  return (
    <div>
      <PageHead title="Projections" info="Type only next month for a product (or leave it); the rest of its balance is spread evenly over the execution months left. ✓ Looks right accepts the whole order. Orders nobody confirms keep the automatic values when the window closes.">
        {edit && changedOrders.length ? <button type="button" className="primary" disabled={busy} onClick={() => saveOrders(changedOrders, 'Projections saved')}>Save all changes ({changedOrders.length})</button> : null}
        {edit ? <button type="button" onClick={() => saveOrders(remaining, `${remaining.length} ${remaining.length === 1 ? 'order' : 'orders'} confirmed`)} disabled={busy || !remaining.length}
          title="Accept the automatic numbers for every order not done yet">✓ All remaining ({remaining.length})</button> : null}
      </PageHead>
      <div className="pinfo">
        <strong>{fmtMonth(data.cycle)} projection</strong> <span className="muted">· made {dayMonth(data.windowFrom)}–{dayMonth(data.windowTo)} ·</span> {windowInfo}
        {due.length ? <span className="warn-text"> · {due.length} {due.length === 1 ? 'order' : 'orders'} {edit ? 'to do' : 'not confirmed'}{byOwner ? ` (${byOwner})` : ''}</span>
          : data.orders.length ? <span className="good-text"> · all done</span> : null}
        {meta.user.role === 'admin' ? (
          <label className="pwin">Window{' '}
            <select value={data.mode} onChange={(e) => setWindow(e.target.value)}>
              {Object.entries(WINDOW_MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></label>
        ) : null}
      </div>
      <ListToolbar search={{ value: q, onChange: setQ, placeholder: 'Search project, opportunity, product…' }}
        summary={q || active ? `${orders.length} of ${data.orders.length} orders` : `${data.orders.length} orders`}>
        <FiltersButton open={showFilters} onToggle={() => setShowFilters((v) => !v)} count={active} />
        {active ? <Link to="/projections" search={{}}>Clear filters</Link> : null}
        <span className="seg" role="group" aria-label="View">
          <Link to="/projections" search={(s) => ({ ...s, view: undefined })} className={full ? '' : 'on'}>Entry</Link>
          <Link to="/projections" search={(s) => ({ ...s, view: 'full' as const })} className={full ? 'on' : ''} title="Next month, next 3 months, this year and spill over (read-only)">Full view</Link>
        </span>
        {due.length && !search.due ? <button type="button" onClick={() => set('due')('1')}>Only to do</button> : null}
        <button type="button" className="phone-hide-btn" onClick={() => setOpen(new Set(orders.map((o) => o.id)))}>Expand all</button>
        <button type="button" className="phone-hide-btn" onClick={() => setOpen(new Set())}>Collapse all</button>
      </ListToolbar>
      {showFilters ? (
        <div className="card filter-panel"><div className="filters">
          {manager ? <Field name="owner" label="Salesperson" type="select" placeholder="Everyone" value={search.owner ?? ''} onChange={set('owner')}
            options={meta.users.map((u) => [u.id, u.name] as [number, string])} /> : null}
          <Field name="order" label="Order" type="select" placeholder="All orders" value={search.order ?? ''} onChange={set('order')}
            options={data.orders.map((o) => [o.id, `${o.projectName} › ${o.name}`] as [number, string])} />
          <Field name="due" label="Show" type="select" noBlank value={search.due ? '1' : ''} onChange={set('due')}
            options={[['', 'All orders'], ['1', 'To do only']]} />
        </div></div>
      ) : null}
      <ErrorBox error={error} />
      {!orders.length ? <div className="empty">{data.orders.length ? 'Nothing matches the filters.' : 'No active or on-hold orders to project.'}</div> : (
        <div className="proj-scroll"><table className="projections">
          <thead><tr>
            <th>Order / product</th>
            <th className="pexec">Execution<div className="sub">start · duration</div></th>
            <th className="num">Balance</th>
            <th className={`num ${edit ? 'in' : ''}`}>Next month<div className="sub">{fmtMonth(data.cycle)}</div></th>
            <th className="num">Next 3 months<div className="sub">{n3Label}</div></th>
            {full ? <>
              <th className="num">This year<div className="sub">{cyLabel}</div></th>
              <th className="num">Spill over<div className="sub">after {y}</div></th>
            </> : null}
            <th className="pact" />
          </tr></thead>
          {orders.map((o) => {
            const t = sums([o])
            const isOpen = open.has(o.id)
            return (
              <tbody key={o.id}>
                <tr className="group" onClick={() => toggle(o.id)}>
                  <td>
                    <span className="caret">{isOpen ? '▾' : '▸'}</span>
                    <Link to="/projects/$id" params={{ id: o.projectId }} onClick={(e) => e.stopPropagation()}><strong>{o.projectName}</strong></Link>
                    {' › '}<Link to="/oih/$id" params={{ id: o.id }} onClick={(e) => e.stopPropagation()}>{o.name}</Link>
                    {o.oihStatus !== 'active' ? <> <Badge text={OIH_LABEL[o.oihStatus]} kind={oihKind(o.oihStatus)} /></> : null}
                  </td>
                  <td className="pexec" onClick={(e) => e.stopPropagation()}>
                    <button type="button" className={`chip ${o.execStart && o.durationMonths ? '' : 'warn'}`} onClick={() => setExecFor(o)}
                      title="Execution start and duration: the automatic projection is worked out from these. Click to change.">
                      {o.execStart && o.durationMonths ? `${fmtMonth(o.execStart)} · ${fmtNum(o.durationMonths)} m` : 'Set ▸'}</button>
                  </td>
                  <td className="num" data-label="Balance">₹{rupees(t.bal)} L</td><td className="num" data-label={`Next month · ${fmtMonth(data.cycle)}`}>₹{rupees(t.nm)} L</td>
                  <td className="num" data-label={`Next 3 months · ${n3Label}`}>₹{rupees(t.n3)} L</td>
                  {full ? <><td className="num" data-label={`This year · ${cyLabel}`}>₹{rupees(t.cy)} L</td><td className="num" data-label={`Spill over · after ${y}`}>₹{rupees(t.spill)} L</td></> : null}
                  <td className="pact" onClick={(e) => e.stopPropagation()}>{orderAction(o)}</td>
                </tr>
                {isOpen ? o.lines.map((l) => {
                  const k = key(o, l)
                  const v = shown(o, l)
                  const err = problem(o, l)
                  const typed = edits[k] !== undefined
                  return (
                    <tr key={k} className={err ? 'invalid' : typed ? 'edited' : undefined}>
                      <td className="pprod" title={`${l.sapCode ? `SAP ${l.sapCode} · ` : ''}₹${rupees(l.pricePerPack)} per pack`}>
                        {l.product}<span className="muted"> · {fmtNum(l.packSize)} {l.unit} {l.packType}</span>
                        {l.projection === 'manual' && !typed ? <span className="muted" title={l.saved ? `Typed by ${l.saved.by} · ${fmtDate(l.saved.at)}` : 'Typed'}> ✎</span> : null}
                        {err ? <div className="danger-text perr">{err}</div> : null}</td>
                      <td className="pexec" />
                      <td className="num pcell" data-label="Balance">{amount(l.balancePacks, l)}</td>
                      <td className={`num pcell ${edit ? 'in' : ''}`} data-label={`Next month · ${fmtMonth(data.cycle)}`}>
                        {edit
                          ? <span className="pin">
                              <input aria-label={`Next month, ${o.projectName} › ${o.name}, ${l.product}`} type="number" inputMode="decimal" min={0} step="any"
                                value={typed ? edits[k] : l.projection === 'none' ? '' : String(qtyOf(l.nextMonthPacks, l))} placeholder={l.projection === 'none' ? 'type' : undefined}
                                onChange={(ev) => setEdits((x) => ({ ...x, [k]: ev.target.value }))} />
                              <span className="unit">{l.unit}</span>
                              {typed ? <button type="button" className="pi-act" title="Undo" onClick={() => setEdits((x) => { const n = { ...x }; delete n[k]; return n })}>↺</button> : null}
                            </span>
                          : <span className="packs">{v ? `${fmtNum(qtyOf(v.nm, l))} ${l.unit}` : '–'}</span>}
                        {typed && v && Number(edits[k]) > 0 && qtyOf(v.nm, l) !== Number(edits[k])
                          ? <span className="lakh" title="Billed in whole packs">→ {fmtNum(v.nm)} {l.packType || 'packs'} = {fmtNum(qtyOf(v.nm, l))} {l.unit}</span> : null}
                        <span className="lakh">{v ? `₹${rupees(lakh(v.nm, l))} L` : ''}</span>
                      </td>
                      <td className="num pcell" data-label={`Next 3 months · ${n3Label}`}>{amount(v ? v.n3 : null, l)}</td>
                      {full ? <>
                        <td className="num pcell" data-label={`This year · ${cyLabel}`}>{amount(v ? v.cy : null, l)}</td>
                        <td className="num pcell" data-label={`Spill over · after ${y}`}>{amount(v ? Math.max(0, l.balancePacks - v.cy) : null, l)}</td>
                      </> : null}
                      <td className="pact" />
                    </tr>
                  )
                }) : null}
              </tbody>
            )
          })}
          <tfoot><tr><td>Total</td><td /><td className="num" data-label="Balance">₹{rupees(totals.bal)} L</td><td className="num" data-label="Next month">₹{rupees(totals.nm)} L</td>
            <td className="num" data-label="Next 3 months">₹{rupees(totals.n3)} L</td>{full ? <><td className="num" data-label="This year">₹{rupees(totals.cy)} L</td><td className="num" data-label="Spill over">₹{rupees(totals.spill)} L</td></> : null}<td /></tr></tfoot>
        </table></div>
      )}
      {execFor ? <ExecutionDialog order={execFor} onClose={() => setExecFor(null)} onSaved={async () => { setExecFor(null); await router.invalidate() }} /> : null}
    </div>
  )
}

function ExecutionDialog({ order: o, onClose, onSaved }: { order: Order; onClose: () => void; onSaved: () => void }) {
  const { toast } = useFeedback()
  const { busy, error, onSubmit } = useSubmit(async (data) => {
    await updateExecutionFn({ data: { id: o.id, execStart: String(data.execStart ?? ''), durationMonths: Number(data.durationMonths), reason: String(data.reason ?? '') } })
    toast('Execution updated')
    onSaved()
  })
  return (
    <Modal title={`Execution · ${o.projectName} › ${o.name}`} onClose={onClose} small>
      <form onSubmit={onSubmit}>
        <div className="form-grid">
          <Field name="execStart" label="Execution start month" type="month" required defaultValue={o.execStart} />
          <Field name="durationMonths" label="Duration (months)" type="number" required defaultValue={o.durationMonths ?? undefined} />
          <Field name="reason" label="Reason for the change" type="textarea" required wide />
        </div>
        <p className="hint">Automatic projections not yet confirmed are worked out again at once. Confirmed, typed and frozen ones stay as they are.</p>
        <ErrorBox error={error} />
        <div className="form-actions"><button type="button" onClick={onClose}>Cancel</button><button type="submit" className="primary" disabled={busy}>Save</button></div>
      </form>
    </Modal>
  )
}
