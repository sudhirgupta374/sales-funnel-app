import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { OrderDialog, type OrderDraft } from '../../components/OrderDialog.tsx'
import { PageHead } from '../../components/PageHead.tsx'
import { Kpi, Table, fmtL, fmtMonth, fmtNum, plural } from '../../components/ui.tsx'
import { listDealsFn, listOrdersFn } from '../../lib/api.ts'
import { useIsManager } from '../../lib/session.ts'

export const Route = createFileRoute('/_app/orders')({
  ssr: true,
  loader: async () => {
    const [orders, wonDeals] = await Promise.all([listOrdersFn(), listDealsFn({ data: { status: 'WON' } })])
    return { orders, wonDeals }
  },
  head: () => ({ meta: [{ title: 'Order book · Sales Funnel' }] }),
  component: Orders,
})

function Orders() {
  const { orders, wonDeals } = Route.useLoaderData()
  const router = useRouter()
  const manager = useIsManager()
  const [showAll, setShowAll] = useState(false)
  const [editing, setEditing] = useState<OrderDraft | null>(null)
  const rows = showAll ? orders : orders.filter((o) => o.balQty > 0)
  const sum = (k: 'totalValueL' | 'billedValueL' | 'balValueL' | 'cyProjValueL' | 'next3ValueL' | 'spillValueL') => rows.reduce((s, o) => s + (o[k] || 0), 0)
  const money = (label: string, k: Parameters<typeof sum>[0]) => ({ label, num: true, render: (o: (typeof rows)[number]) => fmtNum(o[k]), footer: fmtNum(sum(k)) })

  return (
    <div>
      <PageHead title="Order book (OIH)">
        <a className="btn" href="/api/export/orders">Export CSV</a>
        <button type="button" className="primary" disabled={!wonDeals.length} title={wonDeals.length ? undefined : 'Mark a deal WON first'}
          onClick={() => setEditing({})}>+ Add order</button>
      </PageHead>
      <div className="grid kpis">
        <Kpi label="Balance order book" value={fmtL(sum('balValueL'))} sub={plural(rows.filter((o) => o.balQty > 0).length, 'open line')} />
        <Kpi label="Billed so far" value={fmtL(sum('billedValueL'))} />
        <Kpi label="Current-year projection" value={fmtL(sum('cyProjValueL'))} />
        <Kpi label="Next 3 months" value={fmtL(sum('next3ValueL'))} />
        <Kpi label="Spill over" value={fmtL(sum('spillValueL'))} sub="Balance beyond this year" />
      </div>
      <div className="filters">
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', margin: 0, fontWeight: 500 }}>
          <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Include fully billed orders
        </label>
      </div>
      <Table rows={rows} footer={rows.length > 0} onRow={(o) => setEditing(o)}
        empty={wonDeals.length ? 'No open orders. Click “+ Add order” to record a won order.' : 'No won deals yet. When a deal is marked WON you can record its order here.'}
        columns={[
          { label: 'Conv month', render: (o) => fmtMonth(o.convMonth), footer: 'Total' },
          { label: 'Project', render: (o) => <div><Link to="/deals/$id" params={{ id: o.dealId }} onClick={(e) => e.stopPropagation()}>{o.projectName}</Link><div className="muted">{o.clientName}</div></div> },
          manager && { label: 'Salesperson', render: (o) => o.ownerName },
          { label: 'Segment', render: (o) => <div>{o.businessSegment}<div className="muted">{o.productSegment}</div></div> },
          { label: 'Product', render: (o) => o.productName },
          { label: 'Qty', num: true, render: (o) => `${fmtNum(o.materialQty)} ${o.materialUnit}` },
          money('Total (L)', 'totalValueL'), money('Billed (L)', 'billedValueL'), money('Balance (L)', 'balValueL'),
          money('CY proj (L)', 'cyProjValueL'), money('Next 3 mths (L)', 'next3ValueL'), money('Spill over (L)', 'spillValueL'),
        ]} />
      {editing ? <OrderDialog order={editing} wonDeals={wonDeals} onClose={() => setEditing(null)} onSaved={() => router.invalidate()} /> : null}
    </div>
  )
}
