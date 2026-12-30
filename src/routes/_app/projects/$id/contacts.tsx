import { Link, createFileRoute, notFound } from '@tanstack/react-router'
import { PageHead } from '../../../../components/PageHead.tsx'
import { PhoneLinks } from '../../../../components/ui.tsx'
import { getProjectContactsFn } from '../../../../lib/api.ts'
import { parseIdParam, stringifyIdParam } from '../../../../lib/schemas.ts'
import type { CompanyKind } from '../../../../lib/masters.ts'

export const Route = createFileRoute('/_app/projects/$id/contacts')({
  ssr: true,
  params: { parse: parseIdParam, stringify: stringifyIdParam },
  notFoundComponent: () => <div className="empty">This project doesn’t exist, or you don’t have access to it. <Link to="/projects">Back to the list</Link></div>,
  loader: ({ params }) => {
    if (!params.id) throw notFound()
    return getProjectContactsFn({ data: { id: params.id } })
  },
  head: ({ loaderData }) => ({ meta: [{ title: `Contacts · ${loaderData?.project.name ?? 'Project'} · Sales Funnel` }] }),
  component: ProjectContacts,
})

function ProjectContacts() {
  const { project, companies } = Route.useLoaderData()
  return (
    <div>
      <PageHead title="Contacts" crumbs={[
        { label: 'Projects', to: '/projects' }, { label: project.name, to: '/projects/$id', params: { id: project.id } }, { label: 'Contacts' },
      ]} />
      <p className="muted" style={{ marginTop: -8 }}>Everyone at the account, architect, PMC, EPC, and the applicators and distributors on this project’s opportunities.</p>
      {companies.length ? (
        <div className="grid two">
          {companies.map((c) => (
            <div className="card" key={c.id}>
              <div className="muted" style={{ textTransform: 'capitalize' }}>{c.role}</div>
              <h2 style={{ marginTop: 2 }}><Link to="/companies/$kind" params={{ kind: c.kind as CompanyKind }} search={{ open: c.id }}>{c.name}</Link></h2>
              {c.contacts.length ? (
                <ul className="contacts">
                  {c.contacts.map((p) => (
                    <li key={p.id}>
                      <strong>{p.name}</strong>{p.designation ? <span className="muted"> · {p.designation}</span> : null}
                      <div>{p.phone ? <PhoneLinks phone={p.phone} /> : null}{p.phone && p.email ? ' · ' : ''}{p.email ? <a href={`mailto:${p.email}`}>{p.email}</a> : null}</div>
                    </li>
                  ))}
                </ul>
              ) : <p className="muted">No contacts recorded yet.</p>}
            </div>
          ))}
        </div>
      ) : <div className="card"><p className="muted" style={{ margin: 0 }}>No companies are linked to this project yet.</p></div>}
    </div>
  )
}
