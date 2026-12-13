import { createFileRoute, useNavigate, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { EditDialog, SearchableTable, accountFields } from '../../../components/Directory.tsx'
import { PageHead } from '../../../components/PageHead.tsx'
import { fmtNum } from '../../../components/ui.tsx'
import { listAccountsFn } from '../../../lib/api.ts'
import { useMeta } from '../../../lib/session.ts'

export const Route = createFileRoute('/_app/accounts/')({
  ssr: true,
  loader: () => listAccountsFn(),
  head: () => ({ meta: [{ title: 'Accounts · Sales Funnel' }] }),
  component: Accounts,
})

function Accounts() {
  const rows = Route.useLoaderData()
  const meta = useMeta()
  const router = useRouter()
  const navigate = useNavigate()
  const [adding, setAdding] = useState(false)
  return (
    <div>
      <PageHead title="Key accounts">
        <a className="btn" href="/api/export/accounts">Export CSV</a>
        <button type="button" className="primary" onClick={() => setAdding(true)}>+ New account</button>
      </PageHead>
      <SearchableTable rows={rows} onRow={(r) => navigate({ to: '/accounts/$id', params: { id: r.id } })}
        empty="No accounts yet. Add developers, EPCs and consultants you work with."
        columns={[
          { label: 'Account', render: (r) => <strong>{r.name}</strong> },
          { label: 'Type', render: (r) => r.accountType },
          { label: 'Coverage', render: (r) => r.coverage },
          { label: 'Sector', render: (r) => r.focusedSector },
          { label: 'City', render: (r) => r.city },
          { label: 'Turnover (Cr)', num: true, render: (r) => fmtNum(r.annualTurnoverCr) },
          { label: 'Key contact', render: (r) => <div>{r.contractsName || r.purchaseName || r.designName}<div className="muted">{r.contractsPhone || r.purchasePhone || r.designPhone}</div></div> },
          { label: 'Owner', render: (r) => r.ownerName },
        ]} />
      {adding ? <EditDialog kind="accounts" title="New account" row={{}} fields={accountFields(meta.lists)} onClose={() => setAdding(false)} onSaved={() => router.invalidate()} /> : null}
    </div>
  )
}
