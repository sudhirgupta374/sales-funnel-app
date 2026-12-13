import { createContext, useContext, type ReactNode } from 'react'

// Lets any page header open the sidebar on phones.
export const MenuContext = createContext<() => void>(() => {})

export function PageHead({ title, children }: { title: ReactNode; children?: ReactNode }) {
  const toggle = useContext(MenuContext)
  return (
    <div className="page-head">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <button type="button" className="menu-btn" onClick={toggle} aria-label="Menu">☰</button>
        <h1>{title}</h1>
      </div>
      <div className="actions">{children}</div>
    </div>
  )
}
