import { Await, Link, createFileRoute, notFound, useNavigate, useRouter } from '@tanstack/react-router'
import { Suspense, useState } from 'react'
import { ActivityList, NoteButton } from '../../../../components/Activity.tsx'
import type { CompanyOption } from '../../../../components/Companies.tsx'
import { OpportunityForm } from '../../../../components/OpportunityForm.tsx'
import { PageHead } from '../../../../components/PageHead.tsx'
import { ProjectForm } from '../../../../components/ProjectForm.tsx'
import { Badge, Drawer, Loading, Modal, ProbBadge, Table, fmtDate, fmtL, fmtMonth, fmtNum, thisMonth, useFeedback } from '../../../../components/ui.tsx'
import { deleteProjectFn, getProjectFn, listCompanyOptionsFn } from '../../../../lib/api.ts'
import { STAGE_LABEL } from '../../../../lib/masters.ts'
import { parseIdParam, stringifyIdParam } from '../../../../lib/schemas.ts'
import { masterName, useIsManager, useMeta } from '../../../../lib/session.ts'
import type { ProjectDetail } from '../../../../server/services.ts'

export const Route = createFileRoute('/_app/projects/$id/')({
  ssr: true,
  params: { parse: parseIdParam, stringify: stringifyIdParam },
  notFoundComponent: () => <div className="empty">This project doesn’t exist, or you don’t have access to it. <Link to="/projects">Back to the list</Link></div>,
  loader: async ({ params }) => {
    if (!params.id) throw notFound()
    // The company pick-lists (for the edit and add-opportunity dialogs) stream in after the project itself.
    const companies = listCompanyOptionsFn()
    const project = await getProjectFn({ data: { id: params.id } })
    return { project, companies }
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.project.name ?? 'Project'} · Sales Funnel` }] }),
  component: ProjectPage,
})

function ProjectPage() {
  const { project: p, companies } = Route.useLoaderData()
  const meta = useMeta()
  const manager = useIsManager()
  const router = useRouter()
  const navigate = useNavigate()
  const { toast, confirm } = useFeedback()
  const [dialog, setDialog] = useState<'edit' | 'opportunity' | null>(null)
  const [details, setDetails] = useState(false)
  const [activity, setActivity] = useState(false)
  const refresh = () => router.invalidate()

  const remove = async () => {
    if (!(await confirm(`Delete “${p.name}” with all its opportunities, areas and activity? This can’t be undone.`))) return
    try {
      await deleteProjectFn({ data: { id: p.id } })
      toast('Project deleted')
      navigate({ to: '/projects' })
    } catch (e) { toast((e as Error).message, 'error') }
  }

  const facts: [string, React.ReactNode][] = [
    ['Project type', masterName(meta, p.projectTypeId)], ['Project status', masterName(meta, p.projectStatusId)],
    ['Business segment', [masterName(meta, p.businessSegmentId), masterName(meta, p.subSegmentId)].filter(Boolean).join(' · ')],
    ...p.consultants.map((c) => [masterName(meta, c.roleId), c.name] as [string, React.ReactNode]),
    ['EPC / Civil contractor', p.epcName],
    ['Location', [p.location, p.city, p.state].filter(Boolean).join(', ')],
    ['Key contact', [p.contactName, p.contactPhone].filter(Boolean).join(' · ')], ['Last updated', fmtDate(p.updatedAt)],
  ]

  return (
    <div>
      <PageHead title={p.name} crumbs={[{ label: 'Projects', to: '/projects' }, { label: p.name }]}>
        {manager ? <button type="button" className="danger" onClick={remove}>Delete</button> : null}
      </PageHead>

      <div className="card summary">
        <div className="line">
          {p.mustWin ? <Badge text="★ Must win" kind="warn" /> : null}
          <span className="kv"><span className="k">Account</span><strong>{p.accountName || '–'}</strong></span>
          <span className="kv"><span className="k">Cost</span>₹{fmtNum(p.costCr)} Cr{p.categoryName ? ` · ${p.categoryName}` : ''}</span>
          <span className="kv"><span className="k">Owner</span>{p.ownerName}</span>
        </div>
        <div className="line">
          <span className="kv"><span className="k">Open value</span><strong>{fmtL(p.openValueL)}</strong></span>
          <span className="kv"><span className="k">Total</span>{fmtL(p.totalValueL)}</span>
        </div>
        <div className="bar">
          <button type="button" onClick={() => setDetails((v) => !v)} aria-expanded={details}>{details ? 'Hide details ▴' : 'Details ▾'}</button>
          <Link className="btn" to="/projects/$id/contacts" params={{ id: p.id }}>Contacts</Link>
          <button type="button" onClick={() => setActivity(true)}>Activity <span className="count">{p.activity.length}</span></button>
          <button type="button" onClick={() => setDialog('edit')}>Edit project</button>
        </div>
        {details ? (
          <div className="details">
            <div className="facts">{facts.map(([k, v]) => <div key={k}><label>{k}</label><div>{v || '–'}</div></div>)}</div>
            {p.remarks ? <p style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}><span className="muted">Remarks: </span>{p.remarks}</p> : null}
          </div>
        ) : null}
      </div>

      <div className="section">
        <div className="section-head">
          <h2>Opportunities</h2>
          <button type="button" className="primary" onClick={() => setDialog('opportunity')}>+ Add opportunity</button>
        </div>
        <Opportunities project={p} onRow={(id) => navigate({ to: '/opportunities/$id', params: { id } })} />
      </div>

      {activity ? (
        <Drawer title="Activity" onClose={() => setActivity(false)}>
          <p className="muted" style={{ marginTop: 0 }}>Notes and changes on this project and all its opportunities, newest first.</p>
          <ActivityList items={p.activity} />
        </Drawer>
      ) : null}

      <NoteButton projectId={p.id} about={`the project “${p.name}”`} onAdded={refresh} />

      {dialog ? (
        <Suspense fallback={<Modal title="Loading…" onClose={() => setDialog(null)}><Loading /></Modal>}>
          <Await promise={companies}>
            {(list: CompanyOption[]) => dialog === 'edit' ? (
              <Modal title="Edit project" onClose={() => setDialog(null)}>
                <ProjectForm project={p} companies={list} onSaved={() => { setDialog(null); refresh() }} onCancel={() => setDialog(null)} />
              </Modal>
            ) : (
              <Modal title="Add an opportunity" onClose={() => setDialog(null)}>
                <OpportunityForm projectId={p.id} companies={list}
                  onSaved={() => { setDialog(null); refresh() }} onCancel={() => setDialog(null)} />
              </Modal>
            )}
          </Await>
        </Suspense>
      ) : null}
    </div>
  )
}

function Opportunities({ project: p, onRow }: { project: ProjectDetail; onRow: (id: number) => void }) {
  const meta = useMeta()
  const now = thisMonth()
  return (
    <Table rows={p.opportunities} onRow={(o) => onRow(o.id)} footer
      empty="No opportunities yet. Click “+ Add opportunity” to add one for each package or tender on this project."
      columns={[
        { label: 'Opportunity', render: (o) => <strong>{o.name}</strong>, footer: 'Total' },
        { label: 'Status', render: (o) => <Badge text={masterName(meta, o.salesStatusId)} kind={o.stage === 'won' ? 'good' : o.stage === 'lost' ? 'bad' : o.stage === 'dropped' ? 'muted' : 'open'} /> },
        { label: 'Expected / closed', render: (o) => o.stage === 'open'
          ? <span className={o.expectedConv && o.expectedConv < now ? 'bad-text' : ''}>{fmtMonth(o.expectedConv)}</span>
          : <span className="muted">{STAGE_LABEL[o.stage]} {fmtMonth(o.outcomeMonth)}</span> },
        { label: 'Win probability', render: (o) => <ProbBadge pct={o.probability?.level.pct} /> },
        { label: 'Value (₹ L)', num: true, render: (o) => fmtNum(o.valueL), footer: fmtNum(p.totalValueL) },
        { label: '', render: () => <span className="muted" aria-hidden>›</span> },
      ]} />
  )
}
