/// <reference types="vite/client" />
import { HeadContent, Outlet, Scripts, createRootRoute } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { ConnectionBanner, FeedbackProvider } from '../components/ui.tsx'
import appCss from '../styles.css?url'


export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
      { name: 'theme-color', content: '#1f5fbf' },
      { name: 'apple-mobile-web-app-capable', content: 'yes' },
      { name: 'mobile-web-app-capable', content: 'yes' },
      { name: 'apple-mobile-web-app-title', content: 'Sales Funnel' },
      { name: 'apple-mobile-web-app-status-bar-style', content: 'default' },
      { title: 'Sales Funnel' },
    ],
    links: [{ rel: 'stylesheet', href: appCss }, { rel: 'icon', href: '/icon.svg', type: 'image/svg+xml' },
      { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' }, { rel: 'manifest', href: '/manifest.webmanifest' }],
  }),
  component: () => <FeedbackProvider><Outlet /><ConnectionBanner /></FeedbackProvider>,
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
