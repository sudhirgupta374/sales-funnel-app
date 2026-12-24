import { createFileRoute, redirect } from '@tanstack/react-router'

// The dashboards are being redesigned; until then the home page is the project list.
export const Route = createFileRoute('/_app/')({
  beforeLoad: () => { throw redirect({ to: '/projects' }) },
})
