import { createFileRoute, redirect, useRouter } from '@tanstack/react-router'
import { ErrorBox, Field, useSubmit } from '../components/ui.tsx'
import { getSession, loginFn, setupFn } from '../lib/api.ts'

export const Route = createFileRoute('/login')({
  // Full SSR so the sign-in form is usable as soon as the HTML arrives.
  ssr: true,
  beforeLoad: async () => {
    const s = await getSession()
    if (s.user) throw redirect({ to: '/' })
    return { needsSetup: s.needsSetup }
  },
  head: () => ({ meta: [{ title: 'Sign in · Sales Funnel' }] }),
  component: Login,
})

function Login() {
  const { needsSetup } = Route.useRouteContext()
  const router = useRouter()
  const { busy, error, onSubmit } = useSubmit(async (data) => {
    if (needsSetup) await setupFn({ data })
    else await loginFn({ data: { email: String(data.email ?? ''), password: String(data.password ?? '') } })
    await router.invalidate()
    await router.navigate({ to: '/' })
  })
  return (
    <div className="auth">
      <div className="card">
        <h1>Sales Funnel</h1>
        <p className="muted" style={{ margin: 0 }}>
          {needsSetup ? 'First run: create the admin account. You can add your team afterwards.' : 'Sign in to your team workspace.'}
        </p>
        <form onSubmit={onSubmit}>
          {needsSetup ? <>
            <Field name="name" label="Your name" required autoComplete="name" />
            <Field name="email" label="Email" type="email" required autoComplete="email" />
            <Field name="password" label="Password (8+ characters)" type="password" required autoComplete="new-password" />
            <Field name="region" label="Region" placeholder="e.g. WEST1" />
            <Field name="cluster" label="Cluster" placeholder="e.g. MUMBAI" />
          </> : <>
            <Field name="email" label="Email" type="email" required autoComplete="username" />
            <Field name="password" label="Password" type="password" required autoComplete="current-password" />
          </>}
          <ErrorBox error={error} />
          <button className="primary" type="submit" disabled={busy}>{needsSetup ? 'Create admin account' : 'Sign in'}</button>
        </form>
      </div>
    </div>
  )
}
