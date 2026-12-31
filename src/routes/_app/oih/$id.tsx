import { Link, createFileRoute, notFound, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { PageHead } from '../../../components/PageHead.tsx'
import { Badge, ErrorBox, Field, Modal, fmtL, fmtMonth, fmtNum, useFeedback, useSubmit } from '../../../components/ui.tsx'
import { addBillingFn, deleteBillingFn, getOrderFn, setOrderStatusFn } from '../../../lib/api.ts'
import { parseIdParam, stringifyIdParam } from '../../../lib/schemas.ts'
import { useIsManager, useMeta } from '../../../lib/session.ts'
import type { OrderDetail } from '../../../server/services.ts'
import { OIH_LABEL, oihKind } from '../../../lib/oih.ts'

export const Route = createFileRoute('/_app/oih/$id')({
  ssr: true,
  params: { parse: parseIdParam, stringify: stringifyIdParam },
  notFoundComponent: () => <div className="empty">This order doesn’t exist, or you don’t have access to it. <Link to="/oih">Back to orders</Link></div>,
  loader: async ({ params }) => {
    if (!params.id) throw notFound()
    return getOrderFn({ data: { id: params.id } })
  },
  head: ({ loaderData }) => ({ meta: [{ title: `Order · ${loaderData?.projectName ?? ''} › ${loaderData?.name ?? ''} · Sales Funnel` }] }),
  component: OrderPage,
})

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
const packs = (n: number, type: string) => `${fmtNum(n, 2)} ${type || 'packs'}`

function OrderPage() {
  const o = Route.useLoaderData()
  const router = useRouter()
  const meta = useMeta()
  const manager = useIsManager()
  const { toast, confirm } = useFeedback()
  const [dialog, setDialog] = useState<'billing' | 'status' | null>(null)
  const refresh = () => router.invalidate()
  const t = o.totals
  const removeBilling = async (id: number) => {
    if (!(await confirm('Remove this billing entry?', 'Remove'))) return
    try { await deleteBillingFn({ data: { id } }); toast('Billing entry removed'); refresh() } catch (e) { toast((e as Error).message, 'error') }
  }
  return (
    <div>
      <PageHead title={`Order ${o.code ?? ''} · ${o.projectName} › ${o.name}`} crumbs={[
        { label: 'Order in hand', to: '/oih' }, { label: o.projectName, to: '/projects/$id', params: { id: o.projectId } },
        { label: o.name, to: '/opportunities/$id', params: { id: o.id } }, { label: 'Order' },
      ]} />
      <div className="card summary">
        <div className="line">
          <Badge text={OIH_LABEL[o.status]} kind={oihKind(o.status)} />
          <span className="kv"><span className="k">Won</span>{fmtMonth(o.outcomeMonth)}</span>
          <span className="kv"><span className="k">Execution</span>{fmtMonth(o.execStart) || '–'}{o.durationMonths ? ` · ${fmtNum(o.durationMonths)} months` : ''}</span>
          <span className="kv"><span className="k">Owner</span>{o.ownerName}</span>
          {o.due ? <Link to="/projections" search={{ order: o.id }}><Badge text="Projection due" kind="warn" /></Link> : null}
        </div>
        <div className="line">
          <span className="kv"><span className="k">Order value</span><strong>{fmtL(t.valueL)}</strong></span>
          <span className="kv"><span className="k">Billed</span>{fmtL(t.billedL)}<span className="hint"> (this year {fmtL(t.ytdL)})</span></span>
          <span className="kv"><span className="k">Balance</span><strong>{fmtL(t.balanceL)}</strong></span>
        </div>
        {o.reason ? <p className="muted" style={{ marginBottom: 0 }}>{OIH_LABEL[o.status]}: {o.reason}</p> : null}
        <div className="bar">
          <button type="button" className="primary" onClick={() => setDialog('billing')}>Record billing</button>
          <Link className="btn" to="/projections" search={{ order: o.id }}>Projection</Link>
          <button type="button" onClick={() => setDialog('status')}>Change order status</button>
          <Link className="btn" to="/opportunities/$id" params={{ id: o.id }}>Opportunity</Link>
        </div>
      </div>

      <div className="section">
        <h2>Products</h2>
        <div className="table-wrap line-cards"><table>
          <thead><tr><th>Product</th><th>Areas</th><th className="num">Price per pack (₹)</th><th className="num">Ordered</th><th className="num">Order value (₹ L)</th>
            <th className="num">Billed</th><th className="num">Billed value (₹ L)</th><th className="num">Balance</th><th className="num">Balance value (₹ L)</th></tr></thead>
          <tbody>{o.lines.map((l) => (
            <tr key={l.productId}>
              <td><strong>{l.product}</strong><div className="muted">{l.sapCode} · {fmtNum(l.packSize)} {l.unit} {l.packType}</div></td>
              <td className="muted" data-label="Areas">{l.areas}</td>
              <td className="num" data-label="Price per pack (₹)">{fmtNum(l.pricePerPack)}</td>
              <td className="num" data-label="Ordered">{packs(l.packs, l.packType)}<div className="hint">{fmtNum(l.packs * l.packSize)} {l.unit}</div></td>
              <td className="num" data-label="Order value (₹ L)">{fmtNum(l.valueL)}</td>
              <td className={`num ${l.billedPacks > l.packs ? 'warn-text' : ''}`} data-label="Billed" title={l.billedPacks > l.packs ? 'Billed more than ordered' : undefined}>
                {packs(l.billedPacks, l.packType)}<div className="hint">{fmtNum(l.billedPacks * l.packSize)} {l.unit}</div></td>
              <td className="num" data-label="Billed value (₹ L)">{fmtNum((l.billedPacks * l.pricePerPack) / 1e5)}</td>
              <td className="num" data-label="Balance"><strong>{packs(l.balancePacks, l.packType)}</strong><div className="hint">{fmtNum(l.balancePacks * l.packSize)} {l.unit}</div></td>
              <td className="num" data-label="Balance value (₹ L)"><strong>{fmtNum((l.balancePacks * l.pricePerPack) / 1e5)}</strong></td>
            </tr>
          ))}</tbody>
          {o.lines.length ? <tfoot><tr><td colSpan={4}>Total</td><td className="num" data-label="Order value (₹ L)">{fmtNum(t.valueL)}</td><td /><td className="num" data-label="Billed value (₹ L)">{fmtNum(t.billedL)}</td><td />
            <td className="num" data-label="Balance value (₹ L)"><strong>{fmtNum(t.balanceL)}</strong></td></tr></tfoot> : null}
        </table></div>
        {!o.lines.length ? <p className="muted">This order has no products: add them on the opportunity’s application areas.</p> : null}
      </div>

      <div className="section">
        <div className="card">
          <h2>Billing</h2>
          {o.billing.length ? (
            <div className="table-wrap line-cards"><table className="lines"><thead><tr><th>Date</th><th>PO / invoice</th><th>Product</th><th className="num">Packs</th><th /></tr></thead>
              <tbody>{o.billing.map((b) => (
                <tr key={b.id}>
                  <td>{b.billedOn.split('-').reverse().join('/')}</td><td data-label="PO / invoice">{b.reference || '–'}<div className="hint">{b.userName ?? ''}{b.remarks ? ` · ${b.remarks}` : ''}</div></td>
                  <td data-label="Product">{b.productName}</td><td className="num" data-label="Packs">{fmtNum(b.packs)}</td>
                  <td className="line-action">{b.createdBy === meta.user.id || manager ? <button type="button" className="link danger-text" onClick={() => removeBilling(b.id)}>Remove</button> : null}</td>
                </tr>
              ))}</tbody></table></div>
          ) : <p className="muted">No billing yet.</p>}
          {o.billingByMonth.length ? <>
            <h3 style={{ marginTop: 14 }}>By month</h3>
            <table className="lines"><tbody>{o.billingByMonth.map((b) => <tr key={b.month}><td>{fmtMonth(b.month)}</td><td className="num">{fmtL(b.valueL)}</td></tr>)}</tbody></table>
          </> : null}
        </div>
      </div>

      {dialog === 'billing' ? <BillingDialog order={o} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); refresh() }} /> : null}
      {dialog === 'status' ? <StatusDialog order={o} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); refresh() }} /> : null}
    </div>
  )
}

function BillingDialog({ order: o, onClose, onSaved }: { order: OrderDetail; onClose: () => void; onSaved: () => void }) {
  const { toast } = useFeedback()
  const [qty, setQty] = useState<Record<number, string>>({})
  // Billing is typed in packs; what that comes to in the product's unit (Kg / Ltr / m² …) is shown as you type
  const size = (l: OrderDetail['lines'][number]) => (l.packSize > 0 ? l.packSize : 1)
  const packsOf = (l: OrderDetail['lines'][number]) => Number(qty[l.productId] || 0)
  const { busy, error, onSubmit } = useSubmit(async (data) => {
    await addBillingFn({ data: {
      id: o.id, billedOn: String(data.billedOn), reference: String(data.reference ?? ''), remarks: String(data.remarks ?? ''),
      lines: o.lines.map((l) => ({ productId: l.productId, packs: packsOf(l) })),
    } })
    toast('Billing recorded')
    onSaved()
  })
  return (
    <Modal title="Record billing" onClose={onClose}>
      <form onSubmit={onSubmit}>
        <div className="form-grid">
          <Field name="billedOn" label="Billing date" type="date" required defaultValue={today()} />
          <Field name="reference" label="PO / invoice number" />
          <Field name="remarks" label="Remarks" wide />
        </div>
        <div className="table-wrap line-cards" style={{ marginTop: 12 }}><table className="lines">
          <thead><tr><th>Product</th><th className="num">Balance</th><th className="num">Packs billed now</th></tr></thead>
          <tbody>{o.lines.map((l) => {
            const p = packsOf(l)
            const typed = Number(qty[l.productId]) > 0
            return (
              <tr key={l.productId}><td>{l.product}<div className="hint">{fmtNum(l.packSize)} {l.unit} {l.packType}</div></td>
                <td className="num" data-label="Balance">{packs(l.balancePacks, l.packType)}<div className="hint">{fmtNum(l.balancePacks * size(l))} {l.unit}</div></td>
                <td className="num" data-label="Packs billed now">
                  <span className="unit-input"><input aria-label={`Billed now: ${l.product}`} type="number" inputMode="decimal" min={0} step="any" value={qty[l.productId] ?? ''}
                    onChange={(e) => setQty((q) => ({ ...q, [l.productId]: e.target.value }))} />
                    <span className="muted">{l.packType || 'packs'}</span></span>
                  {typed ? <div className="hint">= {fmtNum(p * size(l))} {l.unit}</div> : null}
                  {p > l.balancePacks + 1e-9 ? <div className="hint warn-text">More than the balance (allowed)</div> : null}</td></tr>
            )
          })}</tbody>
        </table></div>
        <p className="hint">The value is worked out from the order’s price per pack. Leave a product empty if it wasn’t billed.</p>
        <ErrorBox error={error} />
        <div className="form-actions"><button type="button" onClick={onClose}>Cancel</button><button type="submit" className="primary" disabled={busy}>Save billing</button></div>
      </form>
    </Modal>
  )
}

function StatusDialog({ order: o, onClose, onSaved }: { order: OrderDetail; onClose: () => void; onSaved: () => void }) {
  const { toast } = useFeedback()
  const [status, setStatus] = useState<string>(o.status)
  const { busy, error, onSubmit } = useSubmit(async (data) => {
    await setOrderStatusFn({ data: { id: o.id, status: status as never, reason: String(data.reason ?? '') } })
    toast(`Order ${OIH_LABEL[status].toLowerCase()}`)
    onSaved()
  })
  return (
    <Modal title="Change order status" onClose={onClose} small>
      <form onSubmit={onSubmit}>
        <div className="form-grid">
          <Field name="status" label="Order status" type="select" noBlank value={status} onChange={setStatus} options={Object.entries(OIH_LABEL)} wide />
          {status === 'on_hold' || status === 'short_closed' ? <Field name="reason" label="Reason" type="textarea" required wide defaultValue={o.reason} /> : null}
        </div>
        <p className="hint">An order is marked Completed automatically once everything is billed.</p>
        <ErrorBox error={error} />
        <div className="form-actions"><button type="button" onClick={onClose}>Cancel</button><button type="submit" className="primary" disabled={busy}>Save</button></div>
      </form>
    </Modal>
  )
}
