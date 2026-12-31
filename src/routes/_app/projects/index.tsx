import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { PageHead } from '../../../components/PageHead.tsx'
import { DataTable, parseTableState, stringifyTableState, type TableState } from '../../../components/DataTable.tsx'
import { Badge, DownloadButton, Field, FiltersButton, ListToolbar, ProbBadge, fmtDate, fmtL, fmtMonth, fmtNum, plural, thisMonth } from '../../../components/ui.tsx'
import { STAGE_LABEL } from '../../../lib/masters.ts'
import { listProjectsFn } from '../../../lib/api.ts'
import { masterName, masterOptions, useIsManager, useMeta } from '../../../lib/session.ts'
import { projectsSearch, type ProjectsSearch } from '../../../lib/schemas.ts'

/** YYYY-MM of a date, in India time (shown as e.g. “Jan 2027”). */
const monthOf = (d: Date | string) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 7)

export const Route = createFileRoute('/_app/projects/')({
  // Full SSR: the list is the page, so it arrives in the first HTML response.
  ssr: true,
  validateSearch: projectsSearch,
  // The table's own sort / column filters (t) run in the browser; they don't reload the list.
  loaderDeps: ({ search: { t, ...rest } }) => rest,
  loader: ({ deps }) => listProjectsFn({ data: deps }),
  head: () => ({ meta: [{ title: 'Projects · Sales Funnel' }] }),
  component: Projects,
})

const STAGES: [string, string][] = [['open', 'Has an open opportunity'], ['won', 'Has a won opportunity'], ['lost', 'Has a lost opportunity'],
  ['dropped', 'Has a dropped opportunity'], ['none', 'No opportunities yet']]

function Projects() {
  const rows = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const meta = useMeta()
  const manager = useIsManager()
  const numeric = new Set<keyof ProjectsSearch>(['owner', 'account', 'segment', 'productSegment', 'category'])
  const set = (k: keyof ProjectsSearch) => (v: string) =>
    navigate({ search: (s) => ({ ...s, [k]: v ? (numeric.has(k) ? Number(v) : v) : undefined }), replace: true })
  const [q, setQ] = useState(search.q ?? '')
  useEffect(() => {
    const t = setTimeout(() => { if ((search.q ?? '') !== q) set('q')(q) }, 300)
    return () => clearTimeout(t)
  }, [q])

  const now = thisMonth()
  const openValue = rows.reduce((s, r) => s + r.openValueL, 0)
  const { t, ...serverFilters } = search
  const filtered = Object.values(serverFilters).some((v) => v !== undefined)
  const activeFilters = Object.entries(serverFilters).filter(([k, v]) => k !== 'q' && k !== 'dropped' && v !== undefined).length
  const tableState = parseTableState(t)
  const setTableState = (s: TableState) => navigate({ search: (prev) => ({ ...prev, t: stringifyTableState(s) }), replace: true })
  const [showFilters, setShowFilters] = useState(false)

  return (
    <div>
      <PageHead title={search.dropped ? 'Dropped projects' : 'Projects'} info={search.dropped ? 'Projects whose opportunities are all lost or dropped. Open one to restore it.' : undefined}>
        {search.dropped ? <Link className="btn" to="/projects">← Projects</Link> : null}
        <DownloadButton url={`/api/export/open-log?${new URLSearchParams(Object.entries(serverFilters)
          .filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString()}`}
          title="Sheet 1: open opportunities · Sheet 2: won & lost — in the sales-log layout, following the Filters panel">Export log</DownloadButton>
        <Link className="btn primary" to="/projects/new">+ New<span className="phone-hide"> project</span></Link>
      </PageHead>
      <ListToolbar search={{ id: 'project-q', value: q, onChange: setQ, placeholder: 'Search code, project, account, contact…' }}
        summary={<>{plural(rows.length, 'project')} · open value {fmtL(openValue)}</>}>
        <FiltersButton open={showFilters} onToggle={() => setShowFilters((v) => !v)} count={activeFilters} />
        {activeFilters ? <Link to="/projects" search={(s) => ({ q: s.q, t: s.t, dropped: s.dropped })}>Clear filters</Link> : null}
      </ListToolbar>
      {showFilters ? (
        <div className="card filter-panel">
          <div className="filters">
            <Field name="stage" label="Opportunities" type="select" placeholder="All projects" options={STAGES} value={search.stage ?? ''} onChange={set('stage')} />
            <Field name="segment" label="Business segment" type="select" placeholder="All" options={masterOptions(meta, 'businessSegment', search.segment)} value={search.segment ?? ''} onChange={set('segment')} />
            <Field name="productSegment" label="Product segment" type="select" placeholder="All" options={masterOptions(meta, 'productSegment', search.productSegment)} value={search.productSegment ?? ''} onChange={set('productSegment')} />
            <Field name="category" label="Category" type="select" placeholder="All" options={masterOptions(meta, 'projectCategory', search.category)} value={search.category ?? ''} onChange={set('category')} />
            {manager ? <Field name="owner" label="Salesperson" type="select" placeholder="Everyone" value={search.owner ?? ''} onChange={set('owner')}
              options={meta.users.map((u) => [u.id, u.name] as [number, string])} /> : null}
            <Field name="convFrom" label="Converting from" type="month" value={search.convFrom ?? ''} onChange={set('convFrom')} />
            <Field name="convTo" label="Converting to" type="month" value={search.convTo ?? ''} onChange={set('convTo')} />
          </div>
        </div>
      ) : null}
      <DataTable rows={rows} state={tableState} onState={setTableState} footer
        onRow={(r) => navigate({ to: '/projects/$id', params: { id: r.id } })}
        empty={filtered ? 'No projects match these filters.' : 'No projects yet. Click “+ New project” to add one.'}
        columns={[
          { key: 'ref', label: 'Code', sort: (r) => r.code ?? '', render: (r) => <span className="code">{r.code}</span> },
          { key: 'name', label: 'Project', sort: (r) => r.name.toLowerCase(), filter: 'values', value: (r) => (r.mustWin ? 'Must win' : 'Not must win'),
            render: (r) => <div>{r.mustWin ? <span title="Must win">★ </span> : null}<strong>{r.name}</strong></div>, footer: (list) => `${plural(list.length, 'project')}` },
          { key: 'account', label: 'Account', sort: (r) => (r.accountName ?? '').toLowerCase(), filter: 'values', value: (r) => r.accountName ?? '', render: (r) => r.accountName },
          manager && { key: 'owner', label: 'Owner', sort: (r) => r.ownerName, filter: 'values', value: (r) => r.ownerName, render: (r) => r.ownerName },
          { key: 'category', label: 'Category', sort: (r) => r.costCr, filter: 'values', value: (r) => r.categoryName,
            render: (r) => <div>{r.categoryName}<div className="muted">₹{fmtNum(r.costCr)} Cr</div></div> },
          { key: 'segment', label: 'Segment', sort: (r) => masterName(meta, r.businessSegmentId), filter: 'values', value: (r) => masterName(meta, r.businessSegmentId),
            render: (r) => <div>{masterName(meta, r.businessSegmentId)}<div className="muted">{masterName(meta, r.subSegmentId)}</div></div> },
          { key: 'opps', label: 'Opportunities', sort: (r) => r.opportunityCount, filter: 'values',
            value: (r) => r.opportunityCount ? (['open', 'won', 'lost', 'dropped'] as const).filter((k) => r.stageCounts[k]).map((k) => STAGE_LABEL[k]) : ['None'],
            render: (r) => r.opportunityCount ? (
              <div className="stage-counts">
                {r.stageCounts.open ? <Badge text={`${r.stageCounts.open} open`} kind="open" /> : null}
                {r.stageCounts.won ? <Badge text={`${r.stageCounts.won} won`} kind="good" /> : null}
                {r.stageCounts.lost ? <Badge text={`${r.stageCounts.lost} lost`} kind="bad" /> : null}
                {r.stageCounts.dropped ? <Badge text={`${r.stageCounts.dropped} dropped`} kind="muted" /> : null}
              </div>
            ) : <span className="muted">none</span> },
          { key: 'open', label: 'Open value (₹ L)', num: true, sort: (r) => r.openValueL, filter: 'range', value: (r) => r.openValueL,
            render: (r) => fmtNum(r.openValueL), footer: (list) => fmtNum(list.reduce((s, r) => s + r.openValueL, 0)) },
          { key: 'prob', label: 'Win probability', sort: (r) => r.winProbability, filter: 'values', value: (r) => (r.winProbability == null ? '' : `${r.winProbability}%`),
            render: (r) => <ProbBadge pct={r.winProbability} /> },
          { key: 'next', label: 'Next conversion', sort: (r) => r.nextConv, filter: 'month', value: (r) => r.nextConv, render: (r) => {
            const late = !!r.nextConv && r.nextConv < now
            return <span className={late ? 'bad-text' : ''} title={late ? 'Past the expected month' : undefined}>{fmtMonth(r.nextConv)}</span>
          } },
          { key: 'created', label: 'Created', sort: (r) => new Date(r.createdAt).getTime(), filter: 'month', value: (r) => monthOf(r.createdAt),
            render: (r) => <span className="muted nowrap">{fmtMonth(monthOf(r.createdAt))}</span> },
          { key: 'updated', label: 'Last updated', sort: (r) => new Date(r.updatedAt).getTime(), filter: 'month', value: (r) => monthOf(r.updatedAt),
            render: (r) => <span className="muted nowrap" title={fmtDate(r.updatedAt)}>{fmtMonth(monthOf(r.updatedAt))}</span> },
        ]} />
    </div>
  )
}
