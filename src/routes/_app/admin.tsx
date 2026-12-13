import { createFileRoute, redirect, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { PageHead } from '../../components/PageHead.tsx'
import { Badge, ErrorBox, Field, Loading, Modal, Table, useFeedback, useSubmit } from '../../components/ui.tsx'
import { addProductFn, createUserFn, listUsersFn, setProductActiveFn, updateSettingsFn, updateUserFn } from '../../lib/api.ts'
import { clustersOf, useMeta } from '../../lib/session.ts'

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
  const [productQ, setProductQ] = useState('')
  const refresh = () => router.invalidate()

  const settings = useSubmit(async (data) => {
    await updateSettingsFn({ data })
    toast('Settings saved')
    refresh()
  })
  const product = useSubmit(async (data, form) => {
    await addProductFn({ data })
    form.reset()
    toast('Product added')
    refresh()
  })
  const q = productQ.trim().toLowerCase()
  const products = meta.products.filter((p) => !q || p.name.toLowerCase().includes(q) || p.family.toLowerCase().includes(q))

  return (
    <div>
      <PageHead title="Team & settings">
        <button type="button" className="primary" onClick={() => setEditing({})}>+ Add team member</button>
      </PageHead>
      <div className="section">
        <h2>Team</h2>
        <Table rows={users} onRow={setEditing} columns={[
          { label: 'Name', render: (u) => <strong>{u.name}</strong> },
          { label: 'Email', render: (u) => u.email },
          { label: 'Role', render: (u) => <Badge text={u.role} kind={u.role === 'admin' ? 'warn' : ''} /> },
          { label: 'Region', render: (u) => u.region },
          { label: 'Cluster', render: (u) => u.cluster },
          { label: 'Territory', render: (u) => u.territory },
          { label: 'Status', render: (u) => (u.active ? <Badge text="Active" kind="good" /> : <Badge text="Inactive" kind="bad" />) },
        ]} />
      </div>

      <div className="card section">
        <h2>Settings</h2>
        <form onSubmit={settings.onSubmit}>
          <div className="form-grid">
            <Field name="company_name" label="Workspace name" required defaultValue={meta.settings.company_name} />
            <Field name="fy_start_month" label="Financial year starts in" type="select" noBlank defaultValue={meta.settings.fy_start_month}
              options={MONTHS.map((m, i) => [i + 1, m] as [number, string])} hint='Used for "YTD" loss and win-loss periods' />
          </div>
          <ErrorBox error={settings.error} />
          <div className="form-actions"><button className="primary" type="submit" disabled={settings.busy}>Save settings</button></div>
        </form>
      </div>

      <div className="section">
        <h2>Product catalogue ({meta.products.length})</h2>
        <p className="muted">Suggested when entering deals and orders. Untick to hide a product from suggestions.</p>
        <form className="filters" onSubmit={product.onSubmit}>
          <div className="field search"><Field name="name" label="New product name" required /></div>
          <Field name="family" label="Family" list="families" />
          <Field name="category" label="Category" type="select" options={meta.lists.productCategories} />
          <datalist id="families">{Object.keys(meta.familySegment).map((f) => <option key={f} value={f} />)}</datalist>
          <button className="primary" type="submit" disabled={product.busy}>Add product</button>
        </form>
        <ErrorBox error={product.error} />
        <div className="filters"><div className="field search">
          <input type="search" placeholder="Filter products…" aria-label="Filter products" value={productQ} onChange={(e) => setProductQ(e.target.value)} />
        </div></div>
        <Table rows={products.slice(0, 300)} columns={[
          { label: 'Product', render: (p) => p.name },
          { label: 'Family', render: (p) => p.family },
          { label: 'Category', render: (p) => p.category },
          { label: 'In catalogue', render: (p) => (
            <input type="checkbox" defaultChecked={p.active} aria-label={`${p.name} active`} onChange={async (e) => {
              try { await setProductActiveFn({ data: { id: p.id, active: e.target.checked } }); refresh() } catch (err) { toast((err as Error).message, 'error') }
            }} />
          ) },
        ]} />
      </div>

      {editing ? <UserDialog user={editing} clusters={clustersOf(meta)} onClose={() => setEditing(null)} onSaved={refresh} /> : null}
    </div>
  )
}

function UserDialog({ user, clusters, onClose, onSaved }: { user: Partial<U>; clusters: string[]; onClose: () => void; onSaved: () => void }) {
  const { toast } = useFeedback()
  const isNew = !user.id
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
            options={[['sales', 'Sales — sees own deals'], ['manager', 'Manager — sees all deals'], ['admin', 'Admin — manager + team settings']]} />
          <Field name="region" label="Region" placeholder="e.g. WEST1" defaultValue={user.region} />
          <Field name="cluster" label="Cluster" placeholder="e.g. MUMBAI" list="clusters" defaultValue={user.cluster} />
          <Field name="territory" label="Territory" placeholder="e.g. CS_Navi Mumbai" defaultValue={user.territory} />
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
