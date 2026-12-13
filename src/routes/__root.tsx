/// <reference types="vite/client" />
import { HeadContent, Outlet, Scripts, createRootRoute } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { FeedbackProvider } from '../components/ui.tsx'
import appCss from '../styles.css?url'

const icon = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Cpath d='M3 5h26l-10 12v9l-6 3V17z' fill='%231f5fbf'/%3E%3C/svg%3E"

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'Sales Funnel' },
    ],
    links: [{ rel: 'stylesheet', href: appCss }, { rel: 'icon', href: icon }],
  }),
  component: () => <FeedbackProvider><Outlet /></FeedbackProvider>,
  shellComponent: Shell,
  notFoundComponent: () => <div className="main"><div className="empty">Page not found. <a href="/">Go to the dashboard</a></div></div>,
})

function Shell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head><HeadContent /></head>
      <body>{children}<Scripts /></body>
    </html>
  )
}
