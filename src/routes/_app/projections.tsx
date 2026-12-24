import { Link, createFileRoute, useNavigate, useRouter } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import { PageHead } from '../../components/PageHead.tsx'
import { Badge, ErrorBox, Field, Modal, fmtDate, fmtMonth, fmtNum, useFeedback, useSubmit } from '../../components/ui.tsx'
import { getOrderFn, listProjectionsFn, saveProjectionsFn, setProjectionWindowFn, updateExecutionFn } from '../../lib/api.ts'
import { OIH_LABEL, WINDOW_MODES, addMonths, oihKind } from '../../lib/oih.ts'
import { projectionsSearch } from '../../lib/schemas.ts'
import { useIsManager, useMeta } from '../../lib/session.ts'
import type { OrderDetail, ProjectionList } from '../../server/services.ts'

// Projections: every active / on-hold order on one screen, per product. Made monthly, 22–25, for the next month
// (managers also on the 26th; an admin can open or close the window by hand). The automatic spread can be confirmed
// as it is or typed over; whatever nobody saved is fixed at the close. Feeds the OIH sheet of the Excel log.
export const Route = createFileRoute('/_app/projections')({
  ssr: true,
  validateSearch: projectionsSearch,
  loaderDeps: ({ search: { due, ...rest } }) => rest,
  loader: ({ deps }) => listProjectionsFn({ data: deps }),
  head: () => ({ meta: [{ title: 'Projections · Sales Funnel' }] }),
  component: Projections,
})

type Order = ProjectionList['orders'][number]
type Line = Order['lines'][number]
type Col = 'nm' | 'n3' | 'cy'
type Edit = Record<Col, string>
const key = (o: Order, l: Line) => `${o.id}:${l.productId}`
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const mon = (k: string) => MON[Number(k.slice(5, 7)) - 1]
const dayMonth = (d: string) => `${Number(d.slice(8, 10))} ${mon(d.slice(0, 7))}`
const lakh = (packs: number, l: Line) => (packs * l.pricePerPack) / 1e5
const FIELD: Record<Col, 'nextMonthPacks' | 'next3Packs' | 'cyPacks'> = { nm: 'nextMonthPacks', n3: 'next3Packs', cy: 'cyPacks' }

const ICON: Record<string, { icon: string; cls: string; label: string }> = {
  auto: { icon: '○', cls: 'auto', label: 'Auto, not confirmed yet' },
  confirmed: { icon: '✓', cls: 'confirmed', label: 'Auto, confirmed' },
  manual: { icon: '✎', cls: 'manual', label: 'Typed (manual)' },
  frozen: { icon: '❄', cls: 'frozen', label: 'Auto, fixed when the window closed (not confirmed)' },
  none: { icon: '!', cls: 'none', label: 'No execution start or duration: set them, or type the projection' },
  changed: { icon: '●', cls: 'changed', label: 'Changed, not saved' },
}

function Projections() {
  const data = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const router = useRouter()
  const meta = useMeta()
  const manager = useIsManager()
  const { toast } = useFeedback()
  const [showFilters, setShowFilters] = useState(false)
  const [edits, setEdits] = useState<Record<string, Edit>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [history, setHistory] = useState<number | null>(null)
  const [execFor, setExecFor] = useState<Order | null>(null)
  const [menu, setMenu] = useState<string | null>(null)
  const edit = data.canEdit
  const [open, setOpen] = useState<Set<number>>(() => new Set(search.order ? [search.order] : edit ? data.orders.filter((o) => o.due).map((o) => o.id) : []))

  const orders = search.due ? data.orders.filter((o) => o.due) : data.orders
  const due = data.orders.filter((o) => o.due)
  const edited = Object.keys(edits)
  const autoLines = orders.flatMap((o) => o.lines.filter((l) => l.projection === 'auto' && !edits[key(o, l)]).map((l) => ({ o, l })))
  const set = (k: 'owner' | 'order' | 'due') => (v: string) =>
    navigate({ search: (s) => ({ ...s, [k]: v ? (k === 'due' ? true : Number(v)) : undefined }), replace: true })
  const active = [search.owner, search.order, search.due].filter((v) => v !== undefined).length

  const shown = (o: Order, l: Line) => {
    const e = edits[key(o, l)]
    return e ? { nm: Number(e.nm || 0), n3: Number(e.n3 || 0), cy: Number(e.cy || 0) } : { nm: l.nextMonthPacks, n3: l.next3Packs, cy: l.cyPacks }
  }
  const sums = (list: Order[]) => {
    const t = { bal: 0, nm: 0, n3: 0, cy: 0, spill: 0 }
    for (const o of list) for (const l of o.lines) {
      const v = shown(o, l)
      t.bal += lakh(l.balancePacks, l); t.nm += lakh(v.nm, l); t.n3 += lakh(v.n3, l); t.cy += lakh(v.cy, l)
      t.spill += lakh(Math.max(0, l.balancePacks - v.cy), l)
    }
    return t
  }
  const totals = useMemo(() => sums(orders), [orders, edits])
  // The same checks as on saving, shown on the row while typing
  const problem = (o: Order, l: Line) => {
    if (!edits[key(o, l)]) return null
    const v = shown(o, l)
    if ([v.nm, v.n3, v.cy].some((x) => !(x >= 0))) return 'Projections must be 0 or more'
    if (v.nm > v.n3 + 1e-9) return `Next month (${fmtNum(v.nm)}) can’t be more than the next 3 months (${fmtNum(v.n3)})`
    if (v.cy > l.balancePacks + 1e-9) return `This year (${fmtNum(v.cy)}) is more than the balance (${fmtNum(l.balancePacks)} packs)`
    if (v.n3 > l.balancePacks + 1e-9) return `The next 3 months (${fmtNum(v.n3)}) are more than the balance (${fmtNum(l.balancePacks)} packs)`
    if (!data.crossesYear && v.n3 > v.cy + 1e-9) return `The next 3 months (${fmtNum(v.n3)}) can’t be more than this year (${fmtNum(v.cy)})`
    return null
  }
  const problems = orders.flatMap((o) => o.lines.filter((l) => problem(o, l)).map((l) => ({ o, l })))

  const change = (o: Order, l: Line, col: Col, value: string) =>
    setEdits((x) => {
      const blank = l.projection === 'none'
      const cur = x[key(o, l)] ?? { nm: blank ? '' : String(l.nextMonthPacks), n3: blank ? '' : String(l.next3Packs), cy: blank ? '' : String(l.cyPacks) }
      return { ...x, [key(o, l)]: { ...cur, [col]: value } }
    })
  const undo = (k: string) => setEdits((x) => { const n = { ...x }; delete n[k]; return n })
  const save = async (entries: Parameters<typeof saveProjectionsFn>[0]['data']['entries'], done: string, clear?: string[]) => {
    setBusy(true); setError(null); setMenu(null)
    try {
      await saveProjectionsFn({ data: { entries } })
      setEdits((x) => { const n = { ...x }; for (const k of clear ?? []) delete n[k]; return n })
      toast(done)
      await router.invalidate()
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  const saveAll = () => {
    const entries = edited.map((k) => {
      const [oid, pid] = k.split(':').map(Number)
      const e = edits[k]
      return { opportunityId: oid, productId: pid, action: 'save' as const, nextMonthPacks: Number(e.nm || 0), next3Packs: Number(e.n3 || 0), cyPacks: Number(e.cy || 0) }
    })
    return save(entries, `${entries.length} ${entries.length === 1 ? 'projection' : 'projections'} saved`, edited)
  }
  const confirmAll = () => save(autoLines.map(({ o, l }) => ({ opportunityId: o.id, productId: l.productId, action: 'confirm' as const })),
    `${autoLines.length} automatic ${autoLines.length === 1 ? 'projection' : 'projections'} confirmed`)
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
    : data.state === 'manager' ? <><Badge text="Managers only" kind="warn" /> today ({dayMonth(data.managerDay)}) — closed for salespeople</>
    : <><Badge text="Frozen" kind="open" /> next window 22–25 {mon(nextWindow)}</>
  const byOwner = manager ? [...new Set(due.map((o) => o.ownerName))].map((n) => `${n} ${due.filter((o) => o.ownerName === n).length}`).join(' · ') : ''

  const cell = (o: Order, l: Line, col: Col) => {
    const e = edits[key(o, l)]
    const v = shown(o, l)[col]
    return (
      <td className={`num pcell ${edit ? 'in' : ''}`}>
        {edit
          ? <input aria-label={`${col === 'nm' ? 'Next month' : col === 'n3' ? 'Next 3 months' : 'This year'}, ${o.projectName} › ${o.name}, ${l.product}`} type="number" min={0} step="any"
            value={e ? e[col] : l.projection === 'none' ? '' : String(l[FIELD[col]])} placeholder={l.projection === 'none' ? '–' : undefined}
            onChange={(ev) => change(o, l, col, ev.target.value)} />
          : <span className="packs">{l.projection === 'none' ? '–' : fmtNum(v)}</span>}
        <span className="lakh">₹{fmtNum(lakh(v, l))} L</span>
      </td>
    )
  }
  const status = (o: Order, l: Line) => {
    const k = key(o, l)
    const st = edits[k] ? 'changed' : l.projection
    const ic = ICON[st] ?? ICON.none
    const who = l.saved && st !== 'changed' ? `${l.saved.by || 'Automatic'} · ${fmtDate(l.saved.at)}` : ''
    if (st === 'changed') return <span className="pstat"><span className="pi changed" title={ic.label}>{ic.icon}</span>
      <button type="button" className="pi-act" title="Undo the change" onClick={() => undo(k)}>↺</button></span>
    if (st === 'auto' && edit) return <button type="button" className="pi auto" title="Auto — click to confirm" disabled={busy}
      onClick={() => save([{ opportunityId: o.id, productId: l.productId, action: 'confirm' }], 'Confirmed')}>{ic.icon}</button>
    const canReset = edit && (st === 'confirmed' || st === 'manual') && l.auto
    return (
      <span className="pstat">
        <button type="button" className={`pi ${ic.cls}`} title={who ? `${ic.label} · ${who}` : ic.label} onClick={() => setMenu(menu === k ? null : k)}>{ic.icon}</button>
        {menu === k ? (
          <div className="pmenu" role="dialog">
            <strong>{ic.label}</strong>{who ? <div className="hint">{who}</div> : null}
            {canReset ? <button type="button" className="link" disabled={busy}
              onClick={() => save([{ opportunityId: o.id, productId: l.productId, action: 'reset' }], 'Back to the automatic projection')}>Reset to auto</button> : null}
          </div>
        ) : null}
      </span>
    )
  }

  return (
    <div onClick={() => menu && setMenu(null)}>
      <PageHead title="Projections">
        {edit ? <>
          <button type="button" onClick={confirmAll} disabled={busy || !autoLines.length} title="Confirms every automatic projection you haven’t changed">
            Confirm all auto ({autoLines.length})</button>
          <button type="button" className="primary" onClick={saveAll} disabled={busy || !edited.length || problems.length > 0}
            title={problems.length ? 'Fix the rows marked in red first' : undefined}>Save all ({edited.length})</button>
        </> : null}
      </PageHead>
      <div className="pinfo">
        <strong>{fmtMonth(data.cycle)} projection</strong> <span className="muted">· made {dayMonth(data.windowFrom)}–{dayMonth(data.windowTo)} ·</span> {windowInfo}
        {meta.user.role === 'admin' ? (
          <label className="pwin">Window{' '}
            <select value={data.mode} onChange={(e) => setWindow(e.target.value)}>
              {Object.entries(WINDOW_MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></label>
        ) : null}
      </div>
      {due.length ? (
        <div className="warn-box">
          <strong>{due.length} {due.length === 1 ? 'order' : 'orders'} {edit ? 'still to confirm or enter' : 'not confirmed — the automatic values are used'}</strong>
          {byOwner ? <> · {byOwner}</> : null}
          {!search.due ? <> · <button type="button" className="link" onClick={() => set('due')('1')}>Show only these</button></> : null}
        </div>
      ) : data.orders.length ? <div className="ok-box">All projections for {fmtMonth(data.cycle)} are done.</div> : null}
      <div className="toolbar">
        <button type="button" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters}>
          Filters{active ? <span className="count">{active}</span> : null} {showFilters ? '▴' : '▾'}
        </button>
        {active ? <Link to="/projections" search={{}}>Clear filters</Link> : null}
        <button type="button" onClick={() => setOpen(new Set(orders.map((o) => o.id)))}>Expand all</button>
        <button type="button" onClick={() => setOpen(new Set())}>Collapse all</button>
        {edited.length ? <span className="warn-text">{edited.length} unsaved {edited.length === 1 ? 'change' : 'changes'}</span> : null}
        {problems.length ? <span className="danger-text">{problems.length} {problems.length === 1 ? 'row needs' : 'rows need'} fixing: {problems.slice(0, 2).map(({ o, l }) => `${o.projectName} › ${o.name} · ${l.product}`).join('; ')}{problems.length > 2 ? '…' : ''}</span> : null}
      </div>
      {showFilters ? (
        <div className="card filter-panel"><div className="filters">
          {manager ? <Field name="owner" label="Salesperson" type="select" placeholder="Everyone" value={search.owner ?? ''} onChange={set('owner')}
            options={meta.users.map((u) => [u.id, u.name] as [number, string])} /> : null}
          <Field name="order" label="Order" type="select" placeholder="All orders" value={search.order ?? ''} onChange={set('order')}
            options={data.orders.map((o) => [o.id, `${o.projectName} › ${o.name}`] as [number, string])} />
          <Field name="due" label="Show" type="select" noBlank value={search.due ? '1' : ''} onChange={set('due')}
            options={[['', 'All orders'], ['1', 'Not confirmed only']]} />
        </div></div>
      ) : null}
      <ErrorBox error={error} />
      {!orders.length ? <div className="empty">{data.orders.length ? 'Nothing matches the filters.' : 'No active or on-hold orders to project.'}</div> : (
        <div className="proj-scroll"><table className="projections">
          <thead><tr>
            <th>Order / product</th>
            <th className="num">Balance<div className="sub">packs · ₹ L</div></th>
            <th className="num in">Next month<div className="sub">{fmtMonth(data.cycle)}</div></th>
            <th className="num in">Next 3 months<div className="sub">{n3Label}</div></th>
            <th className="num in">This year<div className="sub">{cyLabel}</div></th>
            <th className="num">Spill over<div className="sub">after {y}</div></th>
            <th className="pcol" />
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
                    {manager ? <span className="muted"> · {o.ownerName}</span> : null}
                    {' '}<button type="button" className={`chip ${o.execStart && o.durationMonths ? '' : 'warn'}`} onClick={(e) => { e.stopPropagation(); setExecFor(o) }}
                      title="Execution start and duration: the automatic projection is worked out from these">
                      {o.execStart && o.durationMonths ? `${fmtMonth(o.execStart)} · ${fmtNum(o.durationMonths)} m ✎` : 'Set execution ▸'}</button>
                    {o.oihStatus !== 'active' ? <> <Badge text={OIH_LABEL[o.oihStatus]} kind={oihKind(o.oihStatus)} /></> : null}
                    {' '}<button type="button" className="link small" onClick={(e) => { e.stopPropagation(); setHistory(o.id) }}>History</button>
                  </td>
                  <td className="num">₹{fmtNum(t.bal)} L</td><td className="num">₹{fmtNum(t.nm)} L</td><td className="num">₹{fmtNum(t.n3)} L</td>
                  <td className="num">₹{fmtNum(t.cy)} L</td><td className="num">₹{fmtNum(t.spill)} L</td>
                  <td className="pcol">{o.due ? <span className="pi none" title="Not confirmed yet">!</span> : <span className="pi confirmed" title="Done">✓</span>}</td>
                </tr>
                {isOpen ? o.lines.map((l) => {
                  const v = shown(o, l)
                  const spill = Math.max(0, l.balancePacks - v.cy)
                  return (
                    <tr key={key(o, l)} className={problem(o, l) ? 'invalid' : edits[key(o, l)] ? 'edited' : undefined}>
                      <td className="pprod" title={`${l.sapCode ? `SAP ${l.sapCode} · ` : ''}₹${fmtNum(l.pricePerPack)} per pack`}>
                        {l.product}<span className="muted"> · {fmtNum(l.packSize)} {l.unit} {l.packType}</span>
                        {problem(o, l) ? <div className="danger-text perr">{problem(o, l)}</div> : null}</td>
                      <td className="num pcell"><span className="packs">{fmtNum(l.balancePacks)}</span><span className="lakh">₹{fmtNum(lakh(l.balancePacks, l))} L</span></td>
                      {cell(o, l, 'nm')}{cell(o, l, 'n3')}{cell(o, l, 'cy')}
                      <td className="num pcell"><span className="packs">{fmtNum(spill)}</span><span className="lakh">₹{fmtNum(lakh(spill, l))} L</span></td>
                      <td className="pcol" onClick={(e) => e.stopPropagation()}>{status(o, l)}</td>
                    </tr>
                  )
                }) : null}
              </tbody>
            )
          })}
          <tfoot><tr><td>Total</td><td className="num">₹{fmtNum(totals.bal)} L</td><td className="num">₹{fmtNum(totals.nm)} L</td>
            <td className="num">₹{fmtNum(totals.n3)} L</td><td className="num">₹{fmtNum(totals.cy)} L</td><td className="num">₹{fmtNum(totals.spill)} L</td><td /></tr></tfoot>
        </table></div>
      )}
      <p className="hint plegend">
        {(['auto', 'confirmed', 'manual', 'frozen', 'changed', 'none'] as const).map((k) => <span key={k}><span className={`pi ${ICON[k].cls}`}>{ICON[k].icon}</span> {ICON[k].label}</span>)}
      </p>
      <p className="hint">Auto = the balance spread evenly over the execution months still to come; it follows billing until it is confirmed or the window closes.</p>
      {history ? <HistoryDialog id={history} onClose={() => setHistory(null)} /> : null}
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

function HistoryDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const [order, setOrder] = useState<OrderDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { getOrderFn({ data: { id } }).then(setOrder, (e) => setError((e as Error).message)) }, [id])
  const how = (s: string) => (s === 'confirmed' ? 'Auto, confirmed' : s === 'auto' ? 'Auto, fixed at the close' : 'Typed')
  return (
    <Modal title={`Projection history${order ? ` · ${order.projectName} › ${order.name}` : ''}`} onClose={onClose}>
      <ErrorBox error={error} />
      {!order ? (error ? null : <p className="muted">Loading…</p>) : order.projections.length ? (
        <table className="lines"><thead><tr><th>For</th><th>Product</th><th className="num">Next month</th><th className="num">Next 3 months</th><th className="num">This year</th><th>How</th><th>By</th></tr></thead>
          <tbody>{order.projections.map((p) => (
            <tr key={p.id}><td>{fmtMonth(p.cycle || p.month)}</td><td>{p.productName}</td><td className="num">{fmtNum(p.nextMonthPacks)}</td>
              <td className="num">{fmtNum(p.next3Packs)}</td><td className="num">{fmtNum(p.cyPacks)}</td>
              <td>{how(p.source)}</td><td className="muted">{p.userName ?? '–'}<div className="hint">{fmtDate(p.createdAt)}</div></td></tr>
          ))}</tbody></table>
      ) : <p className="muted">No projections saved yet.</p>}
    </Modal>
  )
}
