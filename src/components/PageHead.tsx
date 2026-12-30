import { Link } from '@tanstack/react-router'
import { Fragment, createContext, useContext, type ReactNode } from 'react'

// Lets any page header open the sidebar on phones.
export const MenuContext = createContext<() => void>(() => {})

/** One step of the breadcrumb trail. Every step but the last links back up. */
export type Crumb = { label: string; to?: string; params?: Record<string, unknown> }

export function PageHead({ title, crumbs, children, info }: { title: ReactNode; crumbs?: Crumb[]; children?: ReactNode
  /** a short explanation, shown as an ⓘ tooltip next to the title (keeps the space for the list) */
  info?: string }) {
  const toggle = useContext(MenuContext)
  const back = crumbs && crumbs.length > 1 ? [...crumbs.slice(0, -1)].reverse().find((c) => c.to) : undefined
  return (
    <>
      {back ? (
        // phones: one clear way back up, in place of the breadcrumb trail
        <Link className="back-link" to={back.to as never} params={back.params as never}>‹ {back.label}</Link>
      ) : null}
      {crumbs?.length ? (
        <nav className="crumbs" aria-label="Breadcrumb">
          {crumbs.map((c, i) => (
            <Fragment key={i}>
              {i ? <span className="sep" aria-hidden>›</span> : null}
              {c.to && i < crumbs.length - 1
                ? <Link to={c.to as never} params={c.params as never}>{c.label}</Link>
                : <span aria-current={i === crumbs.length - 1 ? 'page' : undefined}>{c.label}</span>}
            </Fragment>
          ))}
        </nav>
      ) : null}
      <div className="page-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <button type="button" className="menu-btn" onClick={toggle} aria-label="Menu">☰</button>
          <h1>{title}</h1>
          {info ? <span className="info-tip" title={info} aria-label={info} tabIndex={0}>ⓘ</span> : null}
        </div>
        <div className="actions">{children}</div>
      </div>
    </>
  )
}
