import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { PageHead } from '../../../components/PageHead.tsx'
import { ProjectForm } from '../../../components/ProjectForm.tsx'
import { Loading } from '../../../components/ui.tsx'
import { listCompanyOptionsFn } from '../../../lib/api.ts'
import { newProjectSearch } from '../../../lib/schemas.ts'

export const Route = createFileRoute('/_app/projects/new')({
  // Data-only SSR: the dropdown data loads on the server, the form renders in the browser.
  ssr: 'data-only',
  pendingComponent: () => <Loading />,
  validateSearch: newProjectSearch,
  loader: () => listCompanyOptionsFn(),
  head: () => ({ meta: [{ title: 'New project · Sales Funnel' }] }),
  component: NewProject,
})

function NewProject() {
  const companies = Route.useLoaderData()
  const { account } = Route.useSearch()
  const navigate = useNavigate()
  return (
    <div>
      <PageHead title="New project" crumbs={[{ label: 'Projects', to: '/projects' }, { label: 'New project' }]} />
      <div className="card">
        <ProjectForm companies={companies} defaultAccount={account}
          onSaved={(id) => navigate({ to: '/projects/$id', params: { id } })}
          onCancel={() => navigate({ to: '/projects' })} />
      </div>
      <p className="muted">After saving, add the project’s opportunities and their application areas.</p>
    </div>
  )
}
