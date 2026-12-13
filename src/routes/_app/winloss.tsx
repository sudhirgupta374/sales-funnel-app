import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { BarChart } from '../../components/BarChart.tsx'
import { PageHead } from '../../components/PageHead.tsx'
import { Badge, Field, Kpi, Table, fmtL, fmtMonth, fmtNum, fmtPct, plural } from '../../components/ui.tsx'
import { getWinLossFn } from '../../lib/api.ts'
import { useIsManager } from '../../lib/session.ts'
import { winLossSearch } from '../../lib/schemas.ts'

export const Route = createFileRoute('/_app/winloss')({
  ssr: true,
  validateSearch: winLossSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => getWinLossFn({ data: deps }),
  head: () => ({ meta: [{ title: 'Win / loss · Sales Funnel' }] }),
  component: WinLoss,
})

type Tally = { name: string; nos: number; value: number }[]

function Chart({ title, rows, color }: { title: string; rows: Tally; color: number }) {
  return (
    <div className="card">
      <h2>{title}</h2>
      {rows.length
        ? <BarChart title={title} horizontal height={Math.max(140, rows.length * 34 + 40)} labels={rows.map((r) => `${r.name} (${r.nos})`)} series={[{ data: rows.map((r) => r.value), color }]} />
        : <p className="muted">Nothing recorded yet.</p>}
    </div>
  )
}

function WinLoss() {
  const d = Route.useLoaderData()
  const navigate = useNavigate({ from: Route.fullPath })
  const manager = useIsManager()
  return (
    <div>
      <PageHead title="Win / loss analysis" />
      <div className="filters">
        <Field name="from" label="Closed since" type="month" value={d.from} onChange={(v) => navigate({ search: { from: v || undefined } })} />
      </div>
      <div className="grid kpis">
        <Kpi label="Won" value={fmtL(d.won.value)} sub={plural(d.won.nos, 'deal')} kind="good" />
        <Kpi label="Lost" value={fmtL(d.lost.value)} sub={plural(d.lost.nos, 'deal')} kind={d.lost.nos ? 'bad' : ''} />
        <Kpi label="Win rate (count)" value={fmtPct(d.winRateByCount)} />
        <Kpi label="Win rate (value)" value={fmtPct(d.winRateByValue)} />
        {d.lossBuckets.map((b) => <Kpi key={b.name} label={`Lost ${b.name.toLowerCase()}`} value={fmtL(b.value)} sub={plural(b.nos, 'deal')} />)}
      </div>
      <div className="grid two">
        <Chart title="Main reasons for losses" rows={d.lossReasons} color={2} />
        <Chart title="Lost against (competitors)" rows={d.lostAgainst} color={4} />
      </div>
      <div className="grid two">
        <Chart title="All loss reasons (1st–3rd)" rows={d.lossReasonsAll} color={2} />
        <Chart title="Main reasons for wins" rows={d.winReasons} color={3} />
      </div>
      <h2>Closed deals since {fmtMonth(d.from)}</h2>
      <Table rows={d.deals} onRow={(r) => navigate({ to: '/deals/$id', params: { id: r.id } })}
        empty="No deals won or lost in this period. Mark a deal WON or LOST on its page to record the outcome."
        columns={[
          { label: 'Month', render: (r) => fmtMonth(r.outcomeMonth) },
          { label: 'Project', render: (r) => <div><strong>{r.projectName}</strong><div className="muted">{r.clientName}</div></div> },
          manager && { label: 'Salesperson', render: (r) => r.ownerName },
          { label: 'Segment', render: (r) => <div>{r.businessSegment}<div className="muted">{r.productSegment}</div></div> },
          { label: 'Value (L)', num: true, render: (r) => fmtNum(r.materialValueL) },
          { label: 'Quote (L)', num: true, render: (r) => fmtNum(r.quotationValueL) },
          { label: 'Result', render: (r) => <Badge text={r.salesStatus} /> },
          { label: 'Our pos.', render: (r) => r.ourPosition },
          { label: 'Against', render: (r) => r.wonLostAgainst },
          { label: 'Main reason', render: (r) => r.reason1 },
        ]} />
    </div>
  )
}
