import { createFileRoute, redirect, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { PageHead } from '../../components/PageHead.tsx'
import { StateCityFields } from '../../components/StateCity.tsx'
import { Badge, ErrorBox, Field, Loading, Modal, Table, useFeedback, useSubmit } from '../../components/ui.tsx'
import { createUserFn, listUsersFn, updateSettingsFn, updateUserFn } from '../../lib/api.ts'
import { clustersOf, mastersOf, useMeta } from '../../lib/session.ts'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export const Route = createFileRoute('/_app/admin')({
  // Data-only SSR: the loader still runs on the server (auth + data in the first response), but this form-heavy,
  // interactive screen renders in the browser; the server HTML shows the pending placeholder.
  ssr: 'data-only',
  pendingComponent: () => <Loading />,
  beforeLoad: ({ context }) => { if (context.user.role !== 'admin') throw redirect({ to: '/' }) },
  loader: () => listUsersFn(),
  head: () => ({ meta: [{ title: 'Team & settings · Sales Funnel' }] }),
  component: Admin,
})

type U = ReturnType<typeof Route.useLoaderData>[number]

function Admin() {
  const users = Route.useLoaderData()
  const meta = useMeta()
  const router = useRouter()
  const { toast } = useFeedback()
  const [editing, setEditing] = useState<Partial<U> | null>(null)
  const refresh = () => router.invalidate()

  const settings = useSubmit(async (data) => {
    await updateSettingsFn({ data })
    toast('Settings saved')
    refresh()
  })
  return (
    <div>
      <PageHead title="Team & settings">
        <button type="button" className="primary" onClick={() => setEditing({})}>+ Add team member</button>
      </PageHead>
      <div className="section">
        <h2>Team</h2>
        <Table rows={users} onRow={setEditing} search={{ placeholder: 'Search name, email, cluster…', text: (u) => [u.name, u.email, u.role, u.region, u.cluster, u.territory, u.city, u.state].join(' ') }} columns={[
          { label: 'Name', render: (u) => <strong>{u.name}</strong> },
          { label: 'Email', render: (u) => u.email },
          { label: 'Role', render: (u) => <Badge text={u.role} kind={u.role === 'admin' ? 'warn' : ''} /> },
          { label: 'Region', render: (u) => u.region },
          { label: 'Cluster', render: (u) => u.cluster },
          { label: 'Territory', render: (u) => u.territory },
          { label: 'Location', render: (u) => [u.city, u.state].filter(Boolean).join(', ') },
          { label: 'Status', render: (u) => (u.active ? <Badge text="Active" kind="good" /> : <Badge text="Inactive" kind="bad" />) },
        ]} />
      </div>

      <div className="card section">
        <h2>Settings</h2>
        <form onSubmit={settings.onSubmit}>
          <div className="form-grid">
            <Field name="company_name" label="Workspace name" required defaultValue={meta.settings.company_name} />
            <Field name="fy_start_month" label="Financial year starts in" type="select" noBlank defaultValue={meta.settings.fy_start_month}
              options={MONTHS.map((m, i) => [i + 1, m] as [number, string])} hint='Used by reports that count from the start of the financial year' />
            <Field name="specified_funnel" label="Dashboard: specified funnel counts" type="select" noBlank defaultValue={meta.settings.specified_funnel ?? 'handled'}
              options={[['handled', 'Open opportunities handled by specifications (Yes)'], ['status', 'Open opportunities whose specification status counts as specified (Masters)']]} />
          </div>
          <ErrorBox error={settings.error} />
          <div className="form-actions"><button className="primary" type="submit" disabled={settings.busy}>Save settings</button></div>
        </form>
      </div>

      <p className="muted">Products, statuses and all other dropdown lists are under <a href="/masters">Masters</a>.</p>

      {editing ? <UserDialog user={editing} clusters={clustersOf(meta)} onClose={() => setEditing(null)} onSaved={refresh} /> : null}
    </div>
  )
}

function UserDialog({ user, clusters, onClose, onSaved }: { user: Partial<U>; clusters: string[]; onClose: () => void; onSaved: () => void }) {
  const { toast } = useFeedback()
  const meta = useMeta()
  const isNew = !user.id
  const territories = mastersOf(meta, 'territory')
  const [territory, setTerritory] = useState(user.territory ?? '')
  const t = territories.find((x) => x.name === territory)
  const territoryCluster = t?.parentId ? meta.masters.find((m) => m.id === t.parentId)?.name ?? '' : ''
  const { busy, error, onSubmit } = useSubmit(async (data) => {
    if (!data.password) delete data.password
    if (isNew) await createUserFn({ data })
    else await updateUserFn({ data: { id: user.id!, input: data } })
    toast(isNew ? 'Person added' : 'Saved')
    onClose()
    onSaved()
  })
  return (
    <Modal title={isNew ? 'Add a team member' : user.name!} onClose={onClose}>
      <form onSubmit={onSubmit}>
        <div className="form-grid">
          <Field name="name" label="Name" required defaultValue={user.name} />
          <Field name="email" label="Email" type="email" required defaultValue={user.email} />
          <Field name="role" label="Role" type="select" noBlank defaultValue={user.role ?? 'sales'}
            options={[['sales', 'Sales — sees own projects'], ['manager', 'Manager — sees all projects'], ['admin', 'Admin — manager + masters + team']]} />
          <Field name="region" label="Region" placeholder="e.g. WEST1" defaultValue={user.region} />
          <Field name="territory" label="Territory" type="select" placeholder="— none —" value={territory} onChange={setTerritory}
            options={territories.filter((t) => t.active || t.name === user.territory).map((t) => [t.name, `${t.name}${t.active ? '' : ' (inactive)'}`] as [string, string])}
            hint="Masters → Territories. It also sets the cluster." />
          {territory
            ? <div className="field"><label>Cluster</label><div className="readonly-value">{territoryCluster || '–'}</div><input type="hidden" name="cluster" value={territoryCluster} /></div>
            : <Field name="cluster" label="Cluster" placeholder="e.g. MUMBAI" list="clusters" defaultValue={user.cluster} />}
          <StateCityFields state={user.state} city={user.city} />
          <p className="hint wide" style={{ margin: 0 }}>State and city: the default for this person’s new projects and directory entries.</p>
          <Field name="password" label={isNew ? 'Temporary password' : 'Reset password'} type="password" required={isNew} autoComplete="new-password"
            hint={isNew ? 'At least 8 characters. Ask them to change it after signing in.' : 'Leave blank to keep the current password'} />
          {!isNew ? <Field name="active" label="Active (can sign in)" type="checkbox" defaultValue={user.active} /> : null}
        </div>
        <datalist id="clusters">{clusters.map((c) => <option key={c} value={c} />)}</datalist>
        <ErrorBox error={error} />
        <div className="form-actions"><button className="primary" type="submit" disabled={busy}>{isNew ? 'Add person' : 'Save'}</button></div>
      </form>
    </Modal>
  )
}
