import { Await, Link, createFileRoute, notFound, useNavigate, useRouter } from '@tanstack/react-router'
import { Suspense, useState } from 'react'
import { DealForm } from '../../../components/DealForm.tsx'
import { OrderDialog, type OrderDraft } from '../../../components/OrderDialog.tsx'
import { PageHead } from '../../../components/PageHead.tsx'
import { Badge, ErrorBox, Loading, Table, fmtDate, fmtNum, useFeedback, useSubmit } from '../../../components/ui.tsx'
import type { getDeal } from '../../../server/services.ts'
import { addNoteFn, deleteDealFn, getDealFn, listAccountsFn, listPartnersFn } from '../../../lib/api.ts'
import { parseIdParam, stringifyIdParam } from '../../../lib/schemas.ts'

export const Route = createFileRoute('/_app/deals/$id')({
  ssr: true,
  params: { parse: parseIdParam, stringify: stringifyIdParam },
  notFoundComponent: () => <div className="empty">This deal doesn’t exist, or you don’t have access to it. <Link to="/deals">Back to the list</Link></div>,
  loader: async ({ params }) => {
    if (!params.id) throw notFound()
    // Start the account/partner pick-lists first but don't wait for them: they stream in after the deal
    // (header, tabs, activity, orders) has been sent, and only the edit form waits on them.
    const lookups = Promise.all([listAccountsFn(), listPartnersFn()]).then(([accounts, partners]) => ({ accounts, partners }))
    const deal = await getDealFn({ data: { id: params.id } })
    return { deal, lookups }
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.deal.projectName ?? 'Deal'} · Sales Funnel` }] }),
  component: DealPage,
})

type Tab = 'details' | 'activity' | 'orders'

function DealPage() {
  const { deal, lookups } = Route.useLoaderData()
  const router = useRouter()
  const navigate = useNavigate()
  const { toast, confirm } = useFeedback()
  const [tab, setTab] = useState<Tab>('details')
  const refresh = () => router.invalidate()

  const remove = async () => {
    if (!(await confirm(`Delete “${deal.projectName}”? Its activity and orders are deleted too.`))) return
    await deleteDealFn({ data: { id: deal.id } })
    toast('Deal deleted')
    navigate({ to: '/deals' })
  }

  return (
    <div>
      <PageHead title={deal.projectName}>
        <Link className="btn" to="/deals">← All deals</Link>
        <button type="button" className="danger" onClick={remove}>Delete</button>
      </PageHead>
      <p className="muted" style={{ marginTop: -10 }}>
        <Badge text={deal.salesStatus} />{' '}
        {deal.mustWin ? <><Badge text="★ Must win" kind="warn" />{' '}</> : null}
        {[deal.clientName, `Owner: ${deal.ownerName}`, `Updated ${fmtDate(deal.updatedAt)}`].filter(Boolean).join(' · ')}
      </p>
      <div className="tabs" role="tablist">
        {([['details', 'Details'], ['activity', `Activity (${deal.activity.length})`], ['orders', `Order book (${deal.orders.length})`]] as [Tab, string][])
          .map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{label}</button>)}
      </div>
      {tab === 'details' ? (
        <Suspense fallback={<Loading label="Loading form…" />}>
          <Await promise={lookups}>
            {({ accounts, partners }) => <DealForm key={String(deal.updatedAt)} deal={deal} accounts={accounts} partners={partners} onSaved={refresh} />}
          </Await>
        </Suspense>
      ) : null}
      {tab === 'activity' ? <Activity deal={deal} onAdded={refresh} /> : null}
      {tab === 'orders' ? <Orders deal={deal} onChanged={refresh} /> : null}
    </div>
  )
}

type DealData = Awaited<ReturnType<typeof getDeal>>

function Activity({ deal, onAdded }: { deal: DealData; onAdded: () => void }) {
  const { toast } = useFeedback()
  const { busy, error, onSubmit } = useSubmit(async (data, form) => {
    await addNoteFn({ data: { id: deal.id, note: String(data.note ?? '') } })
    form.reset()
    toast('Note added')
    onAdded()
  })
  return (
    <div className="grid two">
      <div className="card">
        <h2>Add a note</h2>
        <form onSubmit={onSubmit}>
          <textarea name="note" rows={3} placeholder="Log a call, visit, sample, quotation…" aria-label="New note" />
          <ErrorBox error={error} />
          <div className="form-actions"><button className="primary" type="submit" disabled={busy}>Add note</button></div>
        </form>
      </div>
      <div className="card">
        <h2>History</h2>
        {deal.activity.length ? (
          <ul className="activity">
            {deal.activity.map((a) => <li key={a.id}><div className="note">{a.note}</div><div className="meta">{a.userName ?? 'Someone'} · {fmtDate(a.at)}</div></li>)}
          </ul>
        ) : <p className="muted">No activity yet.</p>}
      </div>
    </div>
  )
}

function Orders({ deal, onChanged }: { deal: DealData; onChanged: () => void }) {
  const [editing, setEditing] = useState<OrderDraft | null>(null)
  if (deal.salesStatus !== 'WON') {
    return <div className="card"><p className="muted" style={{ margin: 0 }}>Order lines can be added once the deal is marked WON. Change the sales status on the Details tab.</p></div>
  }
  return (
    <div>
      <div className="page-head">
        <p className="muted" style={{ margin: 0 }}>Track billing against this won order. Values are calculated from quantity × price.</p>
        <button type="button" className="primary" onClick={() => setEditing({ dealId: deal.id, productName: deal.productName })}>+ Add order line</button>
      </div>
      <Table rows={deal.orders} onRow={(o) => setEditing({ ...o, projectName: deal.projectName })} empty="No order lines yet."
        columns={[
          { label: 'Product', render: (o) => o.productName },
          { label: 'Order qty', num: true, render: (o) => `${fmtNum(o.materialQty)} ${o.materialUnit}` },
          { label: 'Price / unit (₹)', num: true, render: (o) => fmtNum(o.pricePerUnit) },
          { label: 'Total (L)', num: true, render: (o) => fmtNum(o.totalValueL) },
          { label: 'Billed (L)', num: true, render: (o) => fmtNum(o.billedValueL) },
          { label: 'Balance (L)', num: true, render: (o) => fmtNum(o.balValueL) },
          { label: 'CY proj (L)', num: true, render: (o) => fmtNum(o.cyProjValueL) },
          { label: 'Spill over (L)', num: true, render: (o) => fmtNum(o.spillValueL) },
        ]} />
      {editing ? <OrderDialog order={editing} wonDeals={[{ id: deal.id, projectName: deal.projectName, clientName: deal.clientName }]}
        onClose={() => setEditing(null)} onSaved={onChanged} /> : null}
    </div>
  )
}
