import { Await, Link, createFileRoute, notFound, useNavigate, useRouter } from '@tanstack/react-router'
import { Suspense, useState } from 'react'
import { EditDialog, accountFields } from '../../../components/Directory.tsx'
import { PageHead } from '../../../components/PageHead.tsx'
import { Badge, Loading, Table, fmtL, fmtMonth, fmtNum } from '../../../components/ui.tsx'
import { getAccountFn, listAccountDealsFn } from '../../../lib/api.ts'
import { parseIdParam, stringifyIdParam } from '../../../lib/schemas.ts'
import { useIsManager, useMeta } from '../../../lib/session.ts'
import { OPEN_STATUSES } from '../../../lib/lookups.ts'

export const Route = createFileRoute('/_app/accounts/$id')({
  ssr: true,
  params: { parse: parseIdParam, stringify: stringifyIdParam },
  notFoundComponent: () => <div className="empty">This account doesn’t exist, or you don’t have access to it. <Link to="/accounts">Back to the list</Link></div>,
  loader: async ({ params }) => {
    if (!params.id) throw notFound()
    // The profile is awaited (it is the page); the linked deals stream in behind it.
    const deals = listAccountDealsFn({ data: { id: params.id } })
    const account = await getAccountFn({ data: { id: params.id } })
    return { account, deals }
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.account.name ?? 'Account'} · Sales Funnel` }] }),
  component: AccountPage,
})

function AccountPage() {
  const { account: a, deals } = Route.useLoaderData()
  const meta = useMeta()
  const manager = useIsManager()
  const router = useRouter()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const contacts: [string, string, string, string][] = [
    ['Contracts / tendering', a.contractsName, a.contractsPhone, a.contractsEmail],
    ['Purchase', a.purchaseName, a.purchasePhone, a.purchaseEmail],
    ['Design / quality', a.designName, a.designPhone, a.designEmail],
  ]
  const profile: [string, string][] = [
    ['Type', a.accountType], ['Coverage', a.coverage], ['Focused sector', a.focusedSector],
    ['Turnover', a.annualTurnoverCr != null ? `₹${fmtNum(a.annualTurnoverCr)} Cr` : ''],
    ['City', [a.city, a.state].filter(Boolean).join(', ')], ['Head office', a.hoLocation], ['Regional office', a.roLocation], ['Owner', a.ownerName],
  ]
  return (
    <div>
      <PageHead title={a.name}>
        <Link className="btn" to="/accounts">← All accounts</Link>
        <button type="button" onClick={() => setEditing(true)}>{manager || a.ownerId === meta.user.id ? 'Edit' : 'View details'}</button>
        <Link className="btn primary" to="/deals/new" search={{ account: a.id }}>+ New deal</Link>
      </PageHead>
      <div className="grid two">
        <div className="card">
          <h2>Profile</h2>
          <div className="form-grid">{profile.map(([k, v]) => <div key={k}><label>{k}</label><div>{v || '–'}</div></div>)}</div>
          {a.remarks ? <p style={{ whiteSpace: 'pre-wrap' }}>{a.remarks}</p> : null}
        </div>
        <div className="card">
          <h2>Contacts</h2>
          <div className="grid" style={{ gap: 12 }}>
            {contacts.filter(([, n, p, e]) => n || p || e).map(([t, n, p, e]) => (
              <div key={t}><h3>{t}</h3><div>{n}</div><div className="muted">{[p, e].filter(Boolean).join(' · ')}</div></div>
            ))}
            {contacts.every(([, n, p, e]) => !n && !p && !e) ? <p className="muted">No contacts recorded.</p> : null}
          </div>
        </div>
      </div>
      <Suspense fallback={<><h2>Deals with this account</h2><Loading label="Loading deals…" /></>}>
        <Await promise={deals}>
          {(rows) => <LinkedDeals rows={rows} onRow={(id) => navigate({ to: '/deals/$id', params: { id } })} />}
        </Await>
      </Suspense>
      {editing ? <EditDialog kind="accounts" title={a.name} row={a} fields={accountFields(meta.lists)} onClose={() => setEditing(false)} onSaved={() => router.invalidate()} /> : null}
    </div>
  )
}

type LinkedDeal = Awaited<ReturnType<typeof listAccountDealsFn>>[number]

function LinkedDeals({ rows, onRow }: { rows: LinkedDeal[]; onRow: (id: number) => void }) {
  const open = rows.filter((d) => OPEN_STATUSES.includes(d.salesStatus))
  return (
    <>
        <h2>Deals with this account <span className="muted" style={{ fontWeight: 400 }}>· {open.length} open · {fmtL(open.reduce((s, d) => s + (d.materialValueL || 0), 0))}</span></h2>
        <Table rows={rows} onRow={(d) => onRow(d.id)}
          empty="No deals linked yet. Choose this account on a deal’s form to link it."
          columns={[
            { label: 'Project', render: (d) => d.projectName },
            { label: 'Salesperson', render: (d) => d.ownerName },
            { label: 'Value (L)', num: true, render: (d) => fmtNum(d.materialValueL) },
            { label: 'Expected', render: (d) => fmtMonth(d.expectedConv) },
            { label: 'Status', render: (d) => <Badge text={d.salesStatus} /> },
          ]} />
    </>
  )
}
