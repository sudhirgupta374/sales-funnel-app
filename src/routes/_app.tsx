import { Link, Outlet, createFileRoute, redirect, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { MenuContext } from '../components/PageHead.tsx'
import { getMetaFn, getSession, logoutFn } from '../lib/api.ts'
import { useMeta } from '../lib/session.ts'

// Layout for every signed-in page: checks the session, loads reference data, draws the sidebar.
export const Route = createFileRoute('/_app')({
  // Full SSR: the session check runs on the server, so signed-out visitors get a redirect, never a flash of the app.
  // Child routes inherit this unless they opt down (see /deals/new, /me, /admin).
  ssr: true,
  beforeLoad: async () => {
    const s = await getSession()
    if (!s.user) throw redirect({ to: '/login' })
    return { user: s.user }
  },
  loader: () => getMetaFn(),
  staleTime: 30_000,
  component: AppLayout,
})

const NAV: [string, string][] = [
  ['/', 'Dashboard'], ['/deals', 'Funnel'], ['/orders', 'Order book'], ['/winloss', 'Win / Loss'],
  ['/mustwin', 'Must win'], ['/accounts', 'Accounts'], ['/channel', 'Channel'],
]

function AppLayout() {
  const meta = useMeta()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const links = meta.user.role === 'admin' ? [...NAV, ['/admin', 'Team & settings'] as [string, string]] : NAV
  const logout = async () => {
    await logoutFn().catch(() => {})
    await router.invalidate()
    await router.navigate({ to: '/login' })
  }
  return (
    <div className={`shell ${open ? 'nav-open' : ''}`}>
      <aside className="sidebar">
        <div className="brand">{meta.settings.company_name || 'Sales Funnel'}<small>Values in ₹ lakhs</small></div>
        <nav className="nav" aria-label="Main" onClick={() => setOpen(false)}>
          {links.map(([to, label]) => (
            <Link key={to} to={to} activeOptions={{ exact: to === '/' }} activeProps={{ className: 'active' }}>{label}</Link>
          ))}
        </nav>
        <div className="spacer" />
        <div className="who">
          <div><strong>{meta.user.name}</strong></div>
          <div className="role">{[meta.user.role, meta.user.territory || meta.user.cluster].filter(Boolean).join(' · ')}</div>
          <div style={{ marginTop: 8, display: 'flex', gap: 12 }}>
            <Link to="/me" onClick={() => setOpen(false)}>My account</Link>
            <button type="button" className="link" onClick={logout}>Sign out</button>
          </div>
        </div>
      </aside>
      <main className="main"><MenuContext.Provider value={() => setOpen((o) => !o)}><Outlet /></MenuContext.Provider></main>
    </div>
  )
}

