import { useState } from 'react'
import { ErrorBox, Field, Modal, fmtL, useFeedback, useSubmit } from './ui.tsx'
import { createOrderFn, deleteOrderFn, updateOrderFn } from '../lib/api.ts'
import { useMeta } from '../lib/session.ts'
import { orderValues } from '../lib/metrics.ts'

export interface OrderDraft {
  id?: number; dealId?: number; projectName?: string; productName?: string; materialQty?: number; materialUnit?: string
  pricePerUnit?: number; billedQty?: number; cyProjQty?: number; next3ProjQty?: number; remarks?: string
}

// Create or edit an order-in-hand line. `wonDeals` limits which deals a new line can attach to.
export function OrderDialog({ order, wonDeals, onClose, onSaved }: {
  order: OrderDraft; wonDeals: { id: number; projectName: string; clientName: string }[]; onClose: () => void; onSaved: () => void
}) {
  const meta = useMeta()
  const { toast, confirm } = useFeedback()
  const isNew = !order.id
  const [q, setQ] = useState({
    materialQty: order.materialQty ?? 0, pricePerUnit: order.pricePerUnit ?? 0, billedQty: order.billedQty ?? 0,
    cyProjQty: order.cyProjQty ?? 0, next3ProjQty: order.next3ProjQty ?? 0,
  })
  const v = orderValues(q)
  const num = (k: keyof typeof q) => ({
    name: k, type: 'number' as const, value: q[k] || '',
    onChange: (x: string) => setQ((s) => ({ ...s, [k]: Number(x) || 0 })),
  })

  const { busy, error, onSubmit } = useSubmit(async (data) => {
    if (isNew) await createOrderFn({ data })
    else await updateOrderFn({ data: { id: order.id!, input: data } })
    toast(isNew ? 'Order added' : 'Saved')
    onClose()
    onSaved()
  })

  const remove = async () => {
    if (!(await confirm('Delete this order line?'))) return
    await deleteOrderFn({ data: { id: order.id! } })
    toast('Order deleted')
    onClose()
    onSaved()
  }

  return (
    <Modal title={isNew ? 'Add order' : `Order — ${order.projectName || order.productName || ''}`} onClose={onClose}>
      <form onSubmit={onSubmit}>
        <div className="form-grid">
          {isNew ? (
            <Field name="dealId" label="Won deal" type="select" required wide defaultValue={order.dealId}
              options={wonDeals.map((d) => [d.id, `${d.projectName}${d.clientName ? ' — ' + d.clientName : ''}`] as [number, string])} />
          ) : null}
          <Field name="productName" label="Product" list="order-products" defaultValue={order.productName} />
          <Field label="Material qty" required {...num('materialQty')} />
          <Field name="materialUnit" label="Unit" type="select" options={meta.lists.units} defaultValue={order.materialUnit} />
          <Field label="Price per unit (₹)" required {...num('pricePerUnit')} />
          <Field label="Billed qty to date" {...num('billedQty')} />
          <Field label="Current-year projected qty" hint="Still to bill this year" {...num('cyProjQty')} />
          <Field label="Next 3 months projected qty" {...num('next3ProjQty')} />
          <Field name="remarks" label="Remarks" type="textarea" wide defaultValue={order.remarks} />
        </div>
        <datalist id="order-products">{meta.products.filter((p) => p.active).map((p) => <option key={p.id} value={p.name} />)}</datalist>
        <p className="muted">
          Total {fmtL(v.totalValueL)} · billed {fmtL(v.billedValueL)} · balance {fmtL(v.balValueL)} · spill over {fmtL(v.spillValueL)}
        </p>
        <ErrorBox error={error} />
        <div className="form-actions">
          {!isNew ? <button type="button" className="danger" onClick={remove}>Delete</button> : null}
          <button type="submit" className="primary" disabled={busy}>{isNew ? 'Add order' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  )
}
