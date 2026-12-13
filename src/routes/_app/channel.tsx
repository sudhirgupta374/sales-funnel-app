import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { EditDialog, SearchableTable, channelFields } from '../../components/Directory.tsx'
import { PageHead } from '../../components/PageHead.tsx'
import { fmtL, fmtNum, plural } from '../../components/ui.tsx'
import { listPartnersFn } from '../../lib/api.ts'
import { useMeta } from '../../lib/session.ts'

export const Route = createFileRoute('/_app/channel')({
  ssr: true,
  loader: () => listPartnersFn(),
  head: () => ({ meta: [{ title: 'Channel · Sales Funnel' }] }),
  component: Channel,
})

function Channel() {
  const rows = Route.useLoaderData()
  const meta = useMeta()
  const router = useRouter()
  const [editing, setEditing] = useState<(typeof rows)[number] | {} | null>(null)
  const plan = rows.reduce((s, r) => s + (r.cyPlanL || 0), 0)
  const ytd = rows.reduce((s, r) => s + (r.ytdSalesL || 0), 0)
  return (
    <div>
      <PageHead title="Channel partners">
        <a className="btn" href="/api/export/channel">Export CSV</a>
        <button type="button" className="primary" onClick={() => setEditing({})}>+ New partner</button>
      </PageHead>
      {rows.length ? <p className="muted">{plural(rows.length, 'partner')} · CY plan {fmtL(plan)} · YTD sales {fmtL(ytd)}{plan ? ` (${Math.round((ytd / plan) * 100)}% of plan)` : ''}</p> : null}
      <SearchableTable rows={rows} onRow={setEditing} empty="No channel partners yet. Add your PBAs, applicators and distributors."
        columns={[
          { label: 'Partner', render: (r) => <div><strong>{r.name}</strong><div className="muted">{[r.city, r.hoLocation].filter(Boolean).join(' · ')}</div></div> },
          { label: 'Type', render: (r) => r.partnerType },
          { label: 'Segment', render: (r) => r.majorSegment },
          { label: 'Potential (L)', num: true, render: (r) => fmtNum(r.annualPotentialL) },
          { label: 'LY sales (L)', num: true, render: (r) => fmtNum(r.lySalesL) },
          { label: 'CY plan (L)', num: true, render: (r) => fmtNum(r.cyPlanL) },
          { label: 'YTD sales (L)', num: true, render: (r) => fmtNum(r.ytdSalesL) },
          { label: 'vs plan', render: (r) => {
            if (!r.cyPlanL) return ''
            const pct = (r.ytdSalesL || 0) / r.cyPlanL
            return <div title={`${Math.round(pct * 100)}%`}><div className="progress"><span style={{ width: `${Math.min(pct, 1) * 100}%` }} /></div><div className="muted" style={{ fontSize: 12 }}>{Math.round(pct * 100)}%</div></div>
          } },
          { label: 'Key contact', render: (r) => <div>{r.contact1Name}<div className="muted">{r.contact1Phone}</div></div> },
          { label: 'Owner', render: (r) => r.ownerName },
        ]} />
      {editing ? <EditDialog kind="channelPartners" title={'id' in editing ? editing.name : 'New channel partner'} row={editing}
        fields={channelFields(meta.lists)} onClose={() => setEditing(null)} onSaved={() => router.invalidate()} /> : null}
    </div>
  )
}
