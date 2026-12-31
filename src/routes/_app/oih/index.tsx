import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { DataTable, parseTableState, stringifyTableState, type TableState } from '../../../components/DataTable.tsx'
import { PageHead } from '../../../components/PageHead.tsx'
import { Badge, DownloadButton, Field, FiltersButton, fmtL, fmtMonth, fmtNum } from '../../../components/ui.tsx'
import { listOrdersFn } from '../../../lib/api.ts'
import { OIH_LABEL, oihKind } from '../../../lib/oih.ts'
import { ordersSearch } from '../../../lib/schemas.ts'
import { useIsManager, useMeta } from '../../../lib/session.ts'


// Order in hand: every won opportunity, with what was ordered, billed and is left to bill (live). Projections have their own menu.
export const Route = createFileRoute('/_app/oih/')({
  ssr: true,
  validateSearch: ordersSearch,
  loaderDeps: ({ search: { t, closed, ...rest } }) => rest,
  loader: ({ deps }) => listOrdersFn({ data: deps }),
  head: () => ({ meta: [{ title: 'Order in hand · Sales Funnel' }] }),
  component: Orders,
})

const OPEN_STATUSES = ['active', 'on_hold']

function Orders() {
  const all = Route.useLoaderData()
  const search = Route.useSearch()
  // Active and on-hold orders here; short-closed and completed ones on their own page, to keep this list clean
  const closedPage = !!search.closed
  const rows = all.filter((r) => OPEN_STATUSES.includes(r.oihStatus) !== closedPage)
  const closedCount = all.filter((r) => !OPEN_STATUSES.includes(r.oihStatus)).length
  const navigate = useNavigate({ from: Route.fullPath })
  const meta = useMeta()
  const manager = useIsManager()
  const [showFilters, setShowFilters] = useState(false)
  const tableState = parseTableState(search.t)
  const setTableState = (st: TableState) => navigate({ search: (prev) => ({ ...prev, t: stringifyTableState(st) }), replace: true })
  const set = (k: 'owner' | 'status') => (v: string) => navigate({ search: (s) => ({ ...s, [k]: v ? (k === 'owner' ? Number(v) : v) : undefined }), replace: true })
  const active = [search.owner, search.status].filter((v) => v !== undefined).length
  const sum = (list: typeof rows, k: 'valueL' | 'billedL' | 'balanceL') => fmtNum(list.reduce((s, r) => s + r[k], 0))
  return (
    <div>
      <PageHead title={closedPage ? 'Short-closed & completed orders' : 'Order in hand'}
        info={closedPage ? 'Orders that are short-closed or fully billed. One that is made active again goes back to Order in hand.'
          : 'Active and on-hold orders. Open one to record billing as POs come in. Short-closed and completed orders are on their own page; monthly projections are under Projections.'}>
        {closedPage ? <Link className="btn" to="/oih" search={(s) => ({ owner: s.owner })}>← Order in hand</Link> : null}
        <DownloadButton url="/api/export/open-log" title="The Excel log; its third sheet is OIH">Export log</DownloadButton>
      </PageHead>
      <DataTable rows={rows} state={tableState} onState={setTableState} footer search="Search project, opportunity, account, PA / PBA…"
        summary={<>{rows.length} {rows.length === 1 ? 'order' : 'orders'} · balance {fmtL(rows.reduce((s, r) => s + r.balanceL, 0))}</>}
        toolbar={<>
          <FiltersButton open={showFilters} onToggle={() => setShowFilters((v) => !v)} count={active} />
          {active ? <Link to="/oih" search={(s) => ({ t: s.t, closed: s.closed })}>Clear filters</Link> : null}
          {closedPage ? null : <>
            <Link to="/oih" search={(s) => ({ owner: s.owner, closed: 1 })}>Short-closed & completed ({closedCount}) →</Link>
            <Link to="/projections">Projections →</Link>
          </>}
        </>}
        panel={showFilters ? (
          <div className="card filter-panel"><div className="filters">
            {manager ? <Field name="owner" label="Salesperson" type="select" placeholder="Everyone" value={search.owner ?? ''} onChange={set('owner')}
              options={meta.users.map((u) => [u.id, u.name] as [number, string])} /> : null}
            <Field name="status" label="Order status" type="select" placeholder="All" value={search.status ?? ''} onChange={set('status')}
              options={Object.entries(OIH_LABEL).filter(([k]) => OPEN_STATUSES.includes(k) !== closedPage)} />
          </div></div>
        ) : null}
        onRow={(r) => navigate({ to: '/oih/$id', params: { id: r.id } })}
        empty={closedPage ? 'No short-closed or completed orders.' : 'No active or on-hold orders.'} columns={[
          { key: 'ref', label: 'Code', sort: (r) => r.code ?? '', render: (r) => <span className="code">{r.code}</span> },
          { key: 'won', label: 'Won', sort: (r) => r.outcomeMonth, filter: 'month', value: (r) => r.outcomeMonth, render: (r) => fmtMonth(r.outcomeMonth), footer: 'Total' },
          { key: 'project', label: 'Order', sort: (r) => r.projectName.toLowerCase(), searchText: (r) => r.name,
            render: (r) => <div><strong>{r.projectName}</strong><div className="muted">{r.name}</div></div> },
          { key: 'partners', label: 'PA / PBA', filter: 'values', value: (r) => [r.applicatorName ?? '', r.distributorName ?? ''].filter(Boolean),
            render: (r) => <>{r.applicatorName ? <div><span className="muted">PA </span>{r.applicatorName}</div> : null}
              {r.distributorName ? <div><span className="muted">PBA </span>{r.distributorName}</div> : null}</> },
          { key: 'account', label: 'Account', sort: (r) => r.accountName ?? '', filter: 'values', value: (r) => r.accountName ?? '', render: (r) => r.accountName },
          manager && { key: 'owner', label: 'Owner', sort: (r) => r.ownerName, filter: 'values', value: (r) => r.ownerName, render: (r) => r.ownerName },
          { key: 'status', label: 'Status', filter: 'values', value: (r) => OIH_LABEL[r.oihStatus], render: (r) => <Badge text={OIH_LABEL[r.oihStatus]} kind={oihKind(r.oihStatus)} /> },
          { key: 'value', label: 'Order value (₹ L)', num: true, sort: (r) => r.valueL, filter: 'range', value: (r) => r.valueL, render: (r) => fmtNum(r.valueL), footer: (l) => sum(l, 'valueL') },
          { key: 'billed', label: 'Billed (₹ L)', num: true, sort: (r) => r.billedL, render: (r) => fmtNum(r.billedL), footer: (l) => sum(l, 'billedL') },
          { key: 'balance', label: 'Balance (₹ L)', num: true, sort: (r) => r.balanceL, filter: 'range', value: (r) => r.balanceL, render: (r) => fmtNum(r.balanceL), footer: (l) => sum(l, 'balanceL') },
        ]} />
    </div>
  )
}
