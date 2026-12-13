import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { PageHead } from '../../../components/PageHead.tsx'
import { Badge, Field, Table, fmtL, fmtMonth, fmtNum, plural, thisMonth } from '../../../components/ui.tsx'
import { listDealsFn } from '../../../lib/api.ts'
import { useIsManager, useMeta } from '../../../lib/session.ts'
import { OPEN_STATUSES } from '../../../lib/lookups.ts'
import { dealsSearch, type DealsSearch } from '../../../lib/schemas.ts'

type Search = DealsSearch

export const Route = createFileRoute('/_app/deals/')({
  ssr: true,
  validateSearch: dealsSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => listDealsFn({ data: { ...deps, status: deps.status ?? 'open' } }),
  head: () => ({ meta: [{ title: 'Funnel · Sales Funnel' }] }),
  component: Deals,
})

function Deals() {
  const rows = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const meta = useMeta()
  const manager = useIsManager()
  const set = (k: keyof Search) => (v: string) =>
    navigate({ search: (s) => ({ ...s, [k]: k === 'owner' ? (v ? Number(v) : undefined) : k === 'status' ? (v === 'open' ? undefined : v) : v || undefined }), replace: true })
  const [q, setQ] = useState(search.q ?? '')
  useEffect(() => {
    const t = setTimeout(() => { if ((search.q ?? '') !== q) set('q')(q) }, 300)
    return () => clearTimeout(t)
  }, [q])

  const now = thisMonth()
  const total = rows.reduce((s, r) => s + (r.materialValueL || 0), 0)
  const filtered = !!(search.q || search.segment || search.productSegment || search.owner || search.convFrom || search.convTo)

  return (
    <div>
      <PageHead title="Sales funnel">
        <a className="btn" href="/api/export/deals">Export CSV</a>
        <Link className="btn primary" to="/deals/new">+ New deal</Link>
      </PageHead>
      <div className="filters">
        <div className="field search">
          <label htmlFor="deal-q">Search</label>
          <input id="deal-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Project, client, product, city…" />
        </div>
        <Field name="status" label="Sales status" type="select" noBlank value={search.status ?? 'open'} onChange={set('status')}
          options={[['open', 'Open (in funnel)'], ['', 'All'], ['closed', 'Won + lost'], ...meta.lists.salesStatuses]} />
        <Field name="segment" label="Business segment" type="select" placeholder="All" options={Object.keys(meta.businessSegments)} value={search.segment ?? ''} onChange={set('segment')} />
        <Field name="productSegment" label="Product segment" type="select" placeholder="All" options={meta.lists.productSegments} value={search.productSegment ?? ''} onChange={set('productSegment')} />
        {manager ? <Field name="owner" label="Salesperson" type="select" placeholder="Everyone" value={search.owner ?? ''} onChange={set('owner')}
          options={meta.users.map((u) => [u.id, u.name] as [number, string])} /> : null}
        <Field name="convFrom" label="Expected from" type="month" value={search.convFrom ?? ''} onChange={set('convFrom')} />
        <Field name="convTo" label="Expected to" type="month" value={search.convTo ?? ''} onChange={set('convTo')} />
      </div>
      <p className="muted">{plural(rows.length, 'deal')} · {fmtL(total)}</p>
      <Table rows={rows} onRow={(r) => navigate({ to: '/deals/$id', params: { id: r.id } })}
        empty={filtered ? 'No deals match these filters.' : 'No deals yet. Click “+ New deal” to add one.'}
        columns={[
          { label: 'Project', render: (r) => <div>{r.mustWin ? <span title="Must win">★ </span> : null}<strong>{r.projectName}</strong><div className="muted">{[r.clientName, r.city].filter(Boolean).join(' · ')}</div></div> },
          manager && { label: 'Salesperson', render: (r) => r.ownerName },
          { label: 'Segment', render: (r) => <div>{r.businessSegment}<div className="muted">{r.subSegment}</div></div> },
          { label: 'Product', render: (r) => <div>{r.productSegment}<div className="muted">{r.productName}</div></div> },
          { label: 'Value (L)', num: true, render: (r) => fmtNum(r.materialValueL) },
          { label: 'Expected', render: (r) => {
            const late = !!r.expectedConv && r.expectedConv < now && OPEN_STATUSES.includes(r.salesStatus)
            return <span style={late ? { color: 'var(--bad)', fontWeight: 600 } : undefined} title={late ? 'Past the expected month' : undefined}>{fmtMonth(r.expectedConv)}</span>
          } },
          { label: 'Prob.', num: true, render: (r) => (r.probability == null ? '' : `${Math.round(r.probability * 100)}%`) },
          { label: 'Spec', render: (r) => r.specStatus },
          { label: 'Status', render: (r) => <Badge text={r.salesStatus} /> },
        ]} />
    </div>
  )
}
