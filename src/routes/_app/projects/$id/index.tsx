import { Await, Link, createFileRoute, notFound, useNavigate, useRouter } from '@tanstack/react-router'
import { Suspense, useState } from 'react'
import { ActivityList, NoteButton } from '../../../../components/Activity.tsx'
import type { CompanyOption } from '../../../../components/Companies.tsx'
import { OpportunityForm } from '../../../../components/OpportunityForm.tsx'
import { PageHead } from '../../../../components/PageHead.tsx'
import { ProjectForm } from '../../../../components/ProjectForm.tsx'
import { Badge, Drawer, ErrorBox, Field, Loading, Modal, PhoneLinks, ProbBadge, Table, fmtDate, fmtL, fmtMonth, fmtNum, thisMonth, useFeedback, useSubmit } from '../../../../components/ui.tsx'
import { DeleteDialog } from '../../../../components/DeleteDialog.tsx'
import { deleteProjectFn, dropProjectFn, getProjectFn, listCompanyOptionsFn, restoreProjectFn } from '../../../../lib/api.ts'
import { STAGE_LABEL } from '../../../../lib/masters.ts'
import { parseIdParam, stringifyIdParam } from '../../../../lib/schemas.ts'
import { masterName, useIsAdmin, useIsManager, useMeta } from '../../../../lib/session.ts'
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
  const [dialog, setDialog] = useState<'edit' | 'opportunity' | 'delete' | 'drop' | null>(null)
  const admin = useIsAdmin()
  const [details, setDetails] = useState(false)
  const [activity, setActivity] = useState(false)
  const refresh = () => router.invalidate()

  const remove = async (confirmName?: string) => {
    await deleteProjectFn({ data: { id: p.id, confirmName } })
    toast('Project deleted')
    navigate({ to: '/projects' })
  }
  const restore = async () => {
    if (!(await confirm(`Restore “${p.name}” to the Projects list?`, 'Restore'))) return
    try { await restoreProjectFn({ data: { id: p.id } }); toast('Project restored'); refresh() } catch (e) { toast((e as Error).message, 'error') }
  }
  const n = p.opportunities.length
  const stageValue = (stage: string) => p.opportunities.filter((o) => o.stage === stage).reduce((s, o) => s + o.valueL, 0)

  const facts: [string, React.ReactNode][] = [
    ['Project type', masterName(meta, p.projectTypeId)], ['Project status', masterName(meta, p.projectStatusId)],
    ['Business segment', [masterName(meta, p.businessSegmentId), masterName(meta, p.subSegmentId)].filter(Boolean).join(' · ')],
    ['Architect', p.architectName], ['PMC', p.pmcName],
    ['EPC / Civil contractor', p.epcName],
    ['Location', [p.location, p.city, p.state].filter(Boolean).join(', ')],
    ['Key contact', <>{p.contactName}{p.contactName && p.contactPhone ? ' · ' : ''}<PhoneLinks phone={p.contactPhone} /></>], ['Last updated', fmtDate(p.updatedAt)],
  ]

  return (
    <div>
      <PageHead title={p.name} code={p.code} crumbs={[{ label: 'Projects', to: '/projects' }, { label: p.name }]} more={[
        { label: details ? 'Hide details' : 'Details', onClick: () => setDetails((v) => !v) },
        { label: 'Contacts', onClick: () => navigate({ to: '/projects/$id/contacts', params: { id: p.id } }) },
        { label: `Activity (${p.activity.length})`, onClick: () => setActivity(true) },
        { label: 'Edit project', onClick: () => setDialog('edit') },
        { label: 'Restore project', onClick: restore, hidden: !p.dropped },
        { label: 'Drop project', onClick: () => setDialog('drop'), hidden: !p.canDrop },
        { label: 'Delete', onClick: () => setDialog('delete'), danger: true, hidden: !(p.canDelete || admin) },
      ]}>
        {p.dropped ? <button type="button" className="desk-only" onClick={restore}>Restore project</button> : null}
        {p.canDrop ? <button type="button" className="desk-only" onClick={() => setDialog('drop')} title="Every opportunity is lost or dropped: take the project off the list (it stays under Dropped)">Drop project</button> : null}
        {p.canDelete || admin ? <button type="button" className="danger desk-only" onClick={() => setDialog('delete')}>Delete</button> : null}
      </PageHead>

      {p.dropped ? <div className="warn-box"><strong>Dropped</strong> {p.droppedAt ? `on ${fmtDate(p.droppedAt)}` : ''}{p.dropReason ? ` · ${p.dropReason}` : ''}.
        It isn’t on the Projects list. Restore it to add or reopen opportunities.</div> : null}
      <div className="card summary project-summary">
        <div className="line desk-only">
          {p.mustWin ? <Badge text="★ Must win" kind="warn" /> : null}
          <span className="kv"><span className="k">Account</span><strong>{p.accountName || '–'}</strong></span>
          <span className="kv"><span className="k">Cost</span>₹{fmtNum(p.costCr)} Cr{p.categoryName ? ` · ${p.categoryName}` : ''}</span>
          <span className="kv"><span className="k">Owner</span>{p.ownerName}</span>
        </div>
        <div className="line desk-only">
          <span className="kv"><span className="k">Open value</span><strong>{fmtL(p.openValueL)}</strong></span>
          <span className="kv"><span className="k">Total</span>{fmtL(p.totalValueL)}</span>
        </div>
        {/* phones: just the values */}
        <div className="value-grid phone-only-grid">
          {([['Open', p.openValueL], ['Won', stageValue('won')], ['Lost', stageValue('lost')], ['Total', p.totalValueL]] as [string, number][]).map(([k, v]) => (
            <div key={k}><span className="k">{k}</span><strong>{fmtL(v)}</strong></div>
          ))}
        </div>
        <div className="bar desk-only">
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
          {p.dropped ? null : <button type="button" className="primary" onClick={() => setDialog('opportunity')}>+ <span className="phone-hide">Add opportunity</span><span className="phone-only-inline">New</span></button>}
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

      {dialog === 'delete' ? <DeleteDialog what="project" name={p.name} locked={!p.canDelete} onDelete={remove} onClose={() => setDialog(null)}
        gone={[n ? `${n} ${n === 1 ? 'opportunity' : 'opportunities'} with their application areas and products` : 'the project (it has no opportunities)',
          ...(n ? ['their SPAs, and any Order in hand billing and projections'] : []), 'its notes and activity']} /> : null}
      {dialog === 'drop' ? <DropProjectDialog project={p} onClose={() => setDialog(null)} onDone={() => { setDialog(null); refresh() }} /> : null}
      {dialog === 'edit' || dialog === 'opportunity' ? (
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
      search={{ placeholder: 'Search opportunity, PA / PBA…', text: (o) => [o.code, o.name, o.applicatorName, o.distributorName, masterName(meta, o.salesStatusId)].join(' ') }}
      empty="No opportunities yet. Click “+ Add opportunity” to add one for each package or tender on this project."
      columns={[
        { label: 'Code', render: (o) => <span className="code">{o.code}</span> },
        { label: 'Opportunity', render: (o) => <strong>{o.name}</strong>, footer: 'Total' },
        { label: 'PA / PBA', render: (o) => <>{o.applicatorName ? <div><span className="muted">PA </span>{o.applicatorName}</div> : null}
          {o.distributorName ? <div><span className="muted">PBA </span>{o.distributorName}</div> : null}</> },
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

function DropProjectDialog({ project: p, onClose, onDone }: { project: ProjectDetail; onClose: () => void; onDone: () => void }) {
  const { toast } = useFeedback()
  const { busy, error, onSubmit } = useSubmit(async (data) => {
    await dropProjectFn({ data: { id: p.id, reason: String(data.reason ?? '') } })
    toast('Project dropped')
    onDone()
  })
  return (
    <Modal title={`Drop project · ${p.name}`} onClose={onClose} small>
      <form onSubmit={onSubmit}>
        <p className="hint" style={{ marginTop: 0 }}>All its opportunities are lost or dropped. The project leaves the Projects list and stays under
          Dropped → Dropped projects, where it can be restored. Nothing is deleted.</p>
        <Field name="reason" label="Why is it dropped?" type="textarea" required wide placeholder="e.g. Project shelved by the client" />
        <ErrorBox error={error} />
        <div className="form-actions">
          <button type="button" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="primary" disabled={busy}>Drop project</button>
        </div>
      </form>
    </Modal>
  )
}
