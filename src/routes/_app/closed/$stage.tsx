import { Link, createFileRoute, notFound, useNavigate } from '@tanstack/react-router'
import { PageHead } from '../../../components/PageHead.tsx'
import { useState } from 'react'
import { DataTable, parseTableState, stringifyTableState, type TableState } from '../../../components/DataTable.tsx'
import { Field, FiltersButton, fmtL, fmtMonth, fmtNum } from '../../../components/ui.tsx'
import { listClosedFn } from '../../../lib/api.ts'
import { closedSearch } from '../../../lib/schemas.ts'
import { masterName, useIsManager, useMeta } from '../../../lib/session.ts'

const PAGES = {
  won: { title: 'Won', empty: 'No won opportunities yet. Mark an opportunity WON from its page.', hint: 'The last edited first. Each won opportunity is also an order in Order in hand.' },
  lost: { title: 'Lost orders', empty: 'No lost opportunities.', hint: 'The last edited first.' },
  dropped: { title: 'Dropped', empty: 'No dropped opportunities.', hint: 'Cancelled or on-hold projects: out of the funnel, not counted as losses.' },
} as const
type StageKey = keyof typeof PAGES

// Interim lists of closed opportunities (until the Won → OIH and Lost flows are designed).
export const Route = createFileRoute('/_app/closed/$stage')({
  ssr: true,
  params: { parse: (p) => ({ stage: p.stage as StageKey }), stringify: (p) => ({ stage: p.stage }) },
  validateSearch: closedSearch,
  loaderDeps: ({ search: { t, ...rest } }) => rest, // t = table sort / column filters, applied in the browser
  loader: ({ params, deps }) => {
    if (!(params.stage in PAGES)) throw notFound()
    return listClosedFn({ data: { stage: params.stage, ...deps } })
  },
  head: ({ params }) => ({ meta: [{ title: `${PAGES[params.stage]?.title ?? 'Closed'} · Sales Funnel` }] }),
  component: Closed,
})

function Closed() {
  const rows = Route.useLoaderData()
  const { stage } = Route.useParams()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const meta = useMeta()
  const manager = useIsManager()
  const page = PAGES[stage]
  const set = (k: 'owner' | 'from' | 'to') => (v: string) =>
    navigate({ search: (s) => ({ ...s, [k]: v ? (k === 'owner' ? Number(v) : v) : undefined }), replace: true })
  const [showFilters, setShowFilters] = useState(false)
  const activeFilters = [search.owner, search.from, search.to].filter((v) => v !== undefined).length
  const tableState = parseTableState(search.t)
  const setTableState = (s: TableState) => navigate({ search: (prev) => ({ ...prev, t: stringifyTableState(s) }), replace: true })
  const total = rows.reduce((s, r) => s + r.valueL, 0)
  const sum = (list: typeof rows, f: (r: (typeof rows)[number]) => number) => fmtNum(list.reduce((s, r) => s + f(r), 0))
  return (
    <div>
      <PageHead title={page.title} info={page.hint || undefined}>
        {stage === 'dropped' ? <Link className="btn" to="/projects" search={{ dropped: 1 }}>Dropped projects →</Link> : null}
        {stage === 'lost' ? <Link className="btn" to="/closed/$stage" params={{ stage: 'dropped' }}>Dropped →</Link> : null}
        {stage === 'dropped' ? <Link className="btn" to="/closed/$stage" params={{ stage: 'lost' }}>← Lost orders</Link> : null}
      </PageHead>
      <DataTable rows={rows} state={tableState} onState={setTableState} footer empty={page.empty} search="Search project, opportunity, account, PA / PBA…"
        summary={<>{rows.length} {rows.length === 1 ? 'opportunity' : 'opportunities'} · {fmtL(total)}</>}
        toolbar={<>
          <FiltersButton open={showFilters} onToggle={() => setShowFilters((v) => !v)} count={activeFilters} />
          {activeFilters ? <Link to="/closed/$stage" params={{ stage }} search={(s) => ({ t: s.t })}>Clear filters</Link> : null}
        </>}
        panel={showFilters ? (
          <div className="card filter-panel">
            <div className="filters">
              {manager ? <Field name="owner" label="Salesperson" type="select" placeholder="Everyone" value={search.owner ?? ''} onChange={set('owner')}
                options={meta.users.map((u) => [u.id, u.name] as [number, string])} /> : null}
              <Field name="from" label="From month" type="month" value={search.from ?? ''} onChange={set('from')} />
              <Field name="to" label="To month" type="month" value={search.to ?? ''} onChange={set('to')} />
            </div>
          </div>
        ) : null}
        onRow={(r) => navigate({ to: '/opportunities/$id', params: { id: r.id } })}
        columns={[
          { key: 'ref', label: 'Code', sort: (r) => r.code ?? '', render: (r) => <span className="code">{r.code}</span> },
          { key: 'month', label: stage === 'won' ? 'Won month' : stage === 'lost' ? 'Lost month' : 'Month', sort: (r) => r.outcomeMonth, filter: 'month', value: (r) => r.outcomeMonth,
            render: (r) => fmtMonth(r.outcomeMonth), footer: 'Total' },
          { key: 'owner', label: 'Owner', sort: (r) => r.ownerName, filter: 'values', value: (r) => r.ownerName, render: (r) => r.ownerName },
          { key: 'project', label: 'Project', sort: (r) => r.projectName.toLowerCase(), filter: 'values', value: (r) => r.projectName, render: (r) => <strong>{r.projectName}</strong> },
          { key: 'opportunity', label: 'Opportunity', sort: (r) => r.name.toLowerCase(), render: (r) => r.name },
          { key: 'account', label: 'Account', sort: (r) => (r.accountName ?? '').toLowerCase(), filter: 'values', value: (r) => r.accountName ?? '', render: (r) => r.accountName },
          { key: 'partners', label: 'PA / PBA', filter: 'values', value: (r) => [...r.applicatorNames, r.distributorName].filter(Boolean),
            render: (r) => <>{r.applicatorNames.length ? <div><span className="muted">PA </span>{r.applicatorNames.join(', ')}</div> : null}
              {r.distributorName ? <div><span className="muted">PBA </span>{r.distributorName}</div> : null}</> },
          stage === 'won' && { key: 'won', label: 'Won value (₹ L)', num: true, sort: (r) => r.wonValueL ?? 0, filter: 'range', value: (r) => r.wonValueL ?? 0,
            render: (r) => fmtNum(r.wonValueL), footer: (list) => sum(list, (r) => r.wonValueL ?? 0) },
          { key: 'value', label: stage === 'won' ? 'Current value (₹ L)' : stage === 'lost' ? 'Lost value (₹ L)' : 'Value (₹ L)', num: true, sort: (r) => r.valueL,
            filter: 'range', value: (r) => r.valueL, render: (r) => fmtNum(r.valueL), footer: (list) => sum(list, (r) => r.valueL) },
          stage === 'lost' && { key: 'reason', label: 'Lost reason', sort: (r) => masterName(meta, r.lostReasonId), filter: 'values', value: (r) => masterName(meta, r.lostReasonId),
            render: (r) => masterName(meta, r.lostReasonId) },
          stage === 'dropped' && { key: 'remark', label: 'Why', render: (r) => r.closeRemarks },
        ]} />
    </div>
  )
}
