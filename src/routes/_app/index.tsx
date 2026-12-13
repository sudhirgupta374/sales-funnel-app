import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { BarChart } from '../../components/BarChart.tsx'
import { PageHead } from '../../components/PageHead.tsx'
import { Badge, Field, Kpi, Table, fmtL, fmtMonth, fmtNum, plural } from '../../components/ui.tsx'
import { getDashboardFn } from '../../lib/api.ts'
import { clustersOf, useIsManager, useMeta } from '../../lib/session.ts'
import type { DashSection } from '../../lib/metrics.ts'
import { dashboardSearch } from '../../lib/schemas.ts'

export const Route = createFileRoute('/_app/')({
  // Full SSR: the numbers are the page, so they arrive in the first HTML response. Charts draw after hydration.
  ssr: true,
  validateSearch: dashboardSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => getDashboardFn({ data: deps }),
  head: () => ({ meta: [{ title: 'Dashboard · Sales Funnel' }] }),
  component: Dashboard,
})

const LABELS: Record<string, string> = {
  TOTAL: 'Total funnel', SPECIFIED: 'Specified funnel', 'BAL ORDER BOOK': 'Bal order book', 'YTD LOSS': 'YTD loss',
}

function Dashboard() {
  const d = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const meta = useMeta()
  const manager = useIsManager()
  const f = d.funnel.total
  const o = d.oih.total
  const l = d.loss.total
  const noData = !d.stages.length && o['BAL ORDER BOOK'].nos === 0
  const order = meta.lists.salesStatuses
  const stages = [...d.stages].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status))

  return (
    <div>
      <PageHead title="Dashboard"><Link className="btn primary" to="/deals/new">+ New deal</Link></PageHead>
      {manager ? (
        <div className="filters">
          <Field name="cluster" label="Cluster" type="select" placeholder="All clusters" options={clustersOf(meta)}
            value={search.cluster ?? ''} onChange={(v) => navigate({ search: (s) => ({ ...s, cluster: v || undefined }) })} />
          <Field name="owner" label="Salesperson" type="select" placeholder="Everyone"
            options={meta.users.filter((u) => u.role === 'sales').map((u) => [u.id, u.name] as [number, string])}
            value={search.owner ?? ''} onChange={(v) => navigate({ search: (s) => ({ ...s, owner: v ? Number(v) : undefined }) })} />
        </div>
      ) : null}

      <div className="grid kpis">
        <Kpi label="Open funnel" value={fmtL(f.TOTAL.value)} sub={plural(f.TOTAL.nos, 'deal')} />
        <Kpi label="Converting this month" value={fmtL(f['THIS MTH CONV'].value)} sub={`${plural(f['THIS MTH CONV'].nos, 'deal')} · ${fmtMonth(d.asOf)}`} />
        <Kpi label="Next 3 months" value={fmtL(f['3 MTHS CONV'].value)} sub={plural(f['3 MTHS CONV'].nos, 'deal')} />
        <Kpi label="Order book balance" value={fmtL(o['BAL ORDER BOOK'].value)} sub={plural(o['BAL ORDER BOOK'].nos, 'order')} />
        <Kpi label="Lost this year" value={fmtL(l['YTD LOSS'].value)} sub={`${plural(l['YTD LOSS'].nos, 'deal')} since ${fmtMonth(d.fyStart)}`} kind={l['YTD LOSS'].nos ? 'bad' : ''} />
        <Kpi label="Overdue" value={d.overdue.nos} kind={d.overdue.nos ? 'bad' : ''}
          sub={d.overdue.nos ? `${fmtL(d.overdue.value)} past expected month` : 'No open deal is past its month'} />
      </div>

      {noData ? (
        <div className="card section">
          <h2>Welcome!</h2>
          <p className="muted">There are no deals yet. Add your first opportunity to start filling the funnel, then mark deals won or lost as they close.</p>
          <Link className="btn primary" to="/deals/new">+ Add the first deal</Link>
        </div>
      ) : null}

      <div className="grid two">
        <div className="card">
          <h2>Expected conversions — next 12 months</h2>
          <BarChart title="Expected conversions by month" legend
            labels={d.pipelineByMonth.map((m) => fmtMonth(m.month).replace(' 20', " '"))}
            series={[
              { label: 'Funnel value', data: d.pipelineByMonth.map((m) => m.value), color: 1 },
              { label: 'Weighted by probability', data: d.pipelineByMonth.map((m) => m.weighted), color: 0 },
            ]} />
        </div>
        <div className="card">
          <h2>All deals by sales status</h2>
          <BarChart title="Deal value by sales status" horizontal
            labels={stages.map((s) => `${s.status} (${s.nos})`)}
            series={[{ data: stages.map((s) => s.value), color: stages.map((s) => (s.status === 'WON' ? 3 : s.status === 'LOST' ? 2 : 0)) }]} />
        </div>
      </div>

      <DashTable title="Sales funnel" subtitle="Open deals (in-process, quoted, negotiation)" section={d.funnel} showGeo={manager} />
      <DashTable title="Order book — OIH" subtitle="Balance still to be billed on won orders" section={d.oih} showGeo={manager} />
      <DashTable title="Loss analysis" subtitle={`Deals lost since ${fmtMonth(d.fyStart)}, by main reason`} section={d.loss} showGeo={manager} />

      <div className="grid two">
        <div className="section">
          <h2>Project category summary (open funnel)</h2>
          <Table rows={[...d.categories].sort((a, b) => b.value - a.value).map((c) => ({ ...c, id: c.category }))} empty="No open deals."
            columns={[
              { label: 'Category', render: (r) => r.category },
              { label: 'Nos', num: true, render: (r) => r.nos },
              { label: 'Material value', num: true, render: (r) => fmtL(r.value) },
            ]} />
        </div>
        <div className="section">
          <h2>Top ultra mega & mega projects</h2>
          <Table rows={d.topProjects} empty="No open mega projects."
            columns={[
              { label: 'Project', render: (r) => <Link to="/deals/$id" params={{ id: r.id }}>{r.projectName}</Link> },
              { label: 'Category', render: (r) => r.projectCategory },
              { label: 'Cost (Cr)', num: true, render: (r) => fmtNum(r.projectCostCr) },
              { label: 'Material', num: true, render: (r) => fmtL(r.materialValueL) },
              { label: 'Status', render: (r) => <Badge text={r.salesStatus} /> },
            ]} />
        </div>
      </div>
    </div>
  )
}

function DashTable({ title, subtitle, section, showGeo }: { title: string; subtitle: string; section: DashSection; showGeo: boolean }) {
  const cols = section.columns
  const cells = (c: Record<string, { nos: number; value: number }>) => cols.flatMap((k, i) => [
    <td key={`${k}n`} className={`num ${i ? 'sep' : ''}`}>{c[k].nos || '–'}</td>,
    <td key={`${k}v`} className="num">{c[k].value ? fmtNum(c[k].value) : '–'}</td>,
  ])
  return (
    <div className="section">
      <h2>{title} <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}>· {subtitle} · ₹ lakhs</span></h2>
      <div className="table-wrap">
        <table className="dash">
          <thead>
            <tr>
              {showGeo ? <><th rowSpan={2}>Cluster</th><th rowSpan={2}>Territory</th></> : null}
              <th rowSpan={2}>Salesperson</th>
              {cols.map((c) => <th key={c} colSpan={2} className="group">{LABELS[c] ?? c}</th>)}
            </tr>
            <tr>{cols.flatMap((c, i) => [<th key={`${c}n`} className={`num ${i ? 'sep' : ''}`}>Nos</th>, <th key={`${c}v`} className="num">Value</th>])}</tr>
          </thead>
          <tbody>
            {section.rows.length ? section.rows.map((r) => (
              <tr key={r.person.id}>
                {showGeo ? <><td>{r.person.cluster}</td><td>{r.person.territory}</td></> : null}
                <td>{r.person.name}</td>
                {cells(r.cells)}
              </tr>
            )) : <tr><td colSpan={cols.length * 2 + 3} className="empty">No salespeople yet.</td></tr>}
          </tbody>
          <tfoot><tr><td colSpan={showGeo ? 3 : 1}>Total</td>{cells(section.total)}</tr></tfoot>
        </table>
      </div>
    </div>
  )
}
