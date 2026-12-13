import { createFileRoute } from '@tanstack/react-router'
import { PageHead } from '../../components/PageHead.tsx'
import { ErrorBox, Field, Loading, useFeedback, useSubmit } from '../../components/ui.tsx'
import { changePasswordFn } from '../../lib/api.ts'
import { useMeta } from '../../lib/session.ts'

export const Route = createFileRoute('/_app/me')({
  // Data-only SSR: the loader still runs on the server (auth + data in the first response), but this form-heavy,
  // interactive screen renders in the browser; the server HTML shows the pending placeholder.
  ssr: 'data-only',
  pendingComponent: () => <Loading />,
  head: () => ({ meta: [{ title: 'My account · Sales Funnel' }] }),
  component: Me,
})

function Me() {
  const { user: u } = useMeta()
  const { toast } = useFeedback()
  const { busy, error, onSubmit } = useSubmit(async (data, form) => {
    await changePasswordFn({ data: { current: String(data.current ?? ''), password: String(data.password ?? '') } })
    form.reset()
    toast('Password changed')
  })
  return (
    <div>
      <PageHead title="My account" />
      <div className="grid two">
        <div className="card">
          <h2>{u.name}</h2>
          <p className="muted">{u.email}</p>
          <p>Role: {u.role}<br />Region / cluster / territory: {[u.region, u.cluster, u.territory].filter(Boolean).join(' / ') || '–'}</p>
          <p className="muted">Ask an admin to change your role or territory.</p>
        </div>
        <div className="card">
          <h2>Change password</h2>
          <form onSubmit={onSubmit}>
            <div className="form-grid">
              <Field name="current" label="Current password" type="password" required autoComplete="current-password" />
              <Field name="password" label="New password (8+ characters)" type="password" required autoComplete="new-password" />
            </div>
            <ErrorBox error={error} />
            <div className="form-actions"><button className="primary" type="submit" disabled={busy}>Change password</button></div>
          </form>
        </div>
      </div>
    </div>
  )
}
