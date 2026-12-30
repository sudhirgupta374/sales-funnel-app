import { Link, Outlet, createFileRoute, redirect, useRouter } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { MenuContext } from '../components/PageHead.tsx'
import { getMetaFn, getSession, logoutFn } from '../lib/api.ts'
import { useMeta } from '../lib/session.ts'
import { COMPANY_KIND_KEYS, COMPANY_KINDS } from '../lib/masters.ts'

// Layout for every signed-in page: checks the session, loads reference data, draws the sidebar.
export const Route = createFileRoute('/_app')({
  // Full SSR: the session check runs on the server, so signed-out visitors get a redirect, never a flash of the app.
  // Child routes inherit this unless they opt down (see /projects/new, /me, /admin, /masters).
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
  ['/projects', 'Projects'], ['/closed/won', 'Won'], ['/oih', 'Order in hand'], ['/projections', 'Projections'], ['/closed/lost', 'Lost orders'], ['/mustwin', 'Must win'],
]
const DIRECTORIES = COMPANY_KIND_KEYS.map((k) => [`/companies/${k}`, COMPANY_KINDS[k].label] as [string, string])
const ADMIN: [string, string][] = [['/admin', 'Team & settings']]

function AppLayout() {
  // Scrolling over a focused number box shouldn't change its value: let the page scroll instead
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      const t = e.target as HTMLInputElement | null
      if (t?.tagName === 'INPUT' && t.type === 'number' && document.activeElement === t) t.blur()
    }
    document.addEventListener('wheel', onWheel, { passive: true })
    return () => document.removeEventListener('wheel', onWheel)
  }, [])
  const meta = useMeta()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const pending = meta.products.filter((p) => !p.approved).length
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
          {NAV.map(([to, label]) => <Link key={to} to={to} activeProps={{ className: 'active' }}>{label}</Link>)}
          <div className="nav-group">Directories & masters</div>
          {DIRECTORIES.map(([to, label]) => <Link key={to} to={to} activeProps={{ className: 'active' }}>{label}</Link>)}
          <Link to="/masters" activeProps={{ className: 'active' }}>
            Masters{meta.user.role === 'admin' && pending ? <> <span className="count" title="Products waiting for approval">{pending}</span></> : null}
          </Link>
          {meta.user.role === 'admin' ? <>
            <div className="nav-group">Admin</div>
            {ADMIN.map(([to, label]) => <Link key={to} to={to} activeProps={{ className: 'active' }}>{label}</Link>)}
          </> : null}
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
      {open ? <div className="nav-backdrop" aria-hidden="true" onClick={() => setOpen(false)} /> : null}
      <main className="main"><MenuContext.Provider value={() => setOpen((o) => !o)}><Outlet /></MenuContext.Provider></main>
    </div>
  )
}

