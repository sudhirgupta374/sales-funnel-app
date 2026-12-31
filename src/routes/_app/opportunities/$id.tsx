import { Await, Link, createFileRoute, notFound, useNavigate, useRouter } from '@tanstack/react-router'
import { Suspense, useState } from 'react'
import { ActivityList, NoteButton } from '../../../components/Activity.tsx'
import { AreasEditor } from '../../../components/AreasEditor.tsx'
import { OpportunityForm, StatusForm } from '../../../components/OpportunityForm.tsx'
import { PageHead } from '../../../components/PageHead.tsx'
import { SpaDialog } from '../../../components/SpaDialog.tsx'
import { CopyDialog } from '../../../components/CopyDialog.tsx'
import { DeleteDialog } from '../../../components/DeleteDialog.tsx'
import { Badge, Drawer, Loading, Modal, ProbBadge, fmtL, fmtMonth, fmtNum, useFeedback } from '../../../components/ui.tsx'
import { deleteOpportunityFn, getOpportunityFn, listCompanyOptionsFn } from '../../../lib/api.ts'
import { STAGE_LABEL } from '../../../lib/masters.ts'
import { parseIdParam, stringifyIdParam } from '../../../lib/schemas.ts'
import { masterName, useIsAdmin, useIsManager, useMeta } from '../../../lib/session.ts'

export const Route = createFileRoute('/_app/opportunities/$id')({
  ssr: true,
  params: { parse: parseIdParam, stringify: stringifyIdParam },
  notFoundComponent: () => <div className="empty">This opportunity doesn’t exist, or you don’t have access to it. <Link to="/projects">Back to projects</Link></div>,
  loader: async ({ params }) => {
    if (!params.id) throw notFound()
    const companies = listCompanyOptionsFn() // streamed: only the edit dialog waits on it
    const opportunity = await getOpportunityFn({ data: { id: params.id } })
    return { opportunity, companies }
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.opportunity.projectName ?? ''} › ${loaderData?.opportunity.name ?? 'Opportunity'} · Sales Funnel` }] }),
  component: OpportunityPage,
})

function OpportunityPage() {
  const { opportunity: o, companies } = Route.useLoaderData()
  const meta = useMeta()
  const manager = useIsManager()
  const router = useRouter()
  const navigate = useNavigate()
  const { toast, confirm } = useFeedback()
  const [dialog, setDialog] = useState<'edit' | 'status' | 'spa' | 'copy' | 'delete' | null>(null)
  const admin = useIsAdmin()
  const [details, setDetails] = useState(false)
  const [activity, setActivity] = useState(false)
  const refresh = () => router.invalidate()
  const backToProject = () => navigate({ to: '/projects/$id', params: { id: o.projectId } })
  const closed = o.stage !== 'open'
  const canEdit = !closed || manager

  const remove = async (confirmName?: string) => {
    await deleteOpportunityFn({ data: { id: o.id, confirmName } })
    toast('Opportunity deleted')
    backToProject()
  }

  const competitors = o.noCompetitor ? 'No competitor' : o.competitorIds.map((id) => masterName(meta, id)).filter(Boolean).join(', ')
  const yn = (v: boolean | null) => (v == null ? '' : v ? 'Yes' : 'No')
  const facts: [string, React.ReactNode][] = [
    ['Handled by specifications', yn(o.specHandled)],
    ['PA / Applicator', o.applicatorName],
    ['PBA / Distributor', o.distributorName],
    ['Make list / competitors', competitors], ['Owner', o.ownerName],
    ['Quotation value', o.quotationValueL != null ? fmtL(o.quotationValueL) : ''],
    ...(o.stage === 'lost' ? [['Lost reason', masterName(meta, o.lostReasonId)] as [string, React.ReactNode]] : []),
    ...(o.stage === 'won' || o.stage === 'lost' ? ([
      ['Other reasons', [masterName(meta, o.reason2Id), masterName(meta, o.reason3Id)].filter(Boolean).join(' · ')],
      ['MYK position', o.ourPosition],
      [o.stage === 'won' ? 'Won against' : 'Lost against', o.noCompetitor ? 'No competitor' : o.againstUnknown ? 'Not known' : masterName(meta, o.againstCompetitorId)],
      ['Competitor position', o.noCompetitor ? 'NA' : o.competitorPosition],
    ] as [string, React.ReactNode][]) : []),
    ...(closed && o.closeRemarks ? [[`${STAGE_LABEL[o.stage]} remark`, o.closeRemarks] as [string, React.ReactNode]] : []),
    ...(o.stage === 'won' ? ([
      ['Win reason', masterName(meta, o.winReasonId)],
      ['Duration', o.durationMonths != null ? `${fmtNum(o.durationMonths)} months` : ''], ['Execution start', fmtMonth(o.execStart)],
      ['Tripartite warranty', yn(o.tripartite)], ['Technical service', yn(o.techService)],
    ] as [string, React.ReactNode][]) : []),
    ...(o.splitFromId ? [['Split from', <Link key="sf" to="/opportunities/$id" params={{ id: o.splitFromId }}>{o.splitFromName ?? 'the original opportunity'}</Link>] as [string, React.ReactNode]] : []),
    ...(o.splitInto.length ? [['Split into', <span key="si">{o.splitInto.map((x, i) => <span key={x.id}>{i ? ' · ' : ''}<Link to="/opportunities/$id" params={{ id: x.id }}>{x.name}</Link></span>)}</span>] as [string, React.ReactNode]] : []),
    ...(o.balanceOfId ? [['Balance of', <Link key="src" to="/opportunities/$id" params={{ id: o.balanceOfId }}>the opportunity it was the balance of</Link>] as [string, React.ReactNode]] : []),
  ]

  return (
    <div>
      <PageHead code={o.code} title={<><span className="phone-only-inline">{o.projectName} › </span>{o.name}
        {o.applicatorName ? <span className="phone-only-inline title-pa"> · {o.applicatorName}</span> : null}</>} more={[
        { label: details ? 'Hide details' : 'Details', onClick: () => setDetails((v) => !v) },
        { label: `Activity (${o.activity.length})`, onClick: () => setActivity(true) },
        { label: 'Edit details', onClick: () => setDialog('edit'), hidden: !canEdit },
        { label: 'SPA', onClick: () => setDialog('spa') },
        { label: 'Copy…', onClick: () => setDialog('copy') },
        { label: 'Order in hand', onClick: () => navigate({ to: '/oih/$id', params: { id: o.id } }), hidden: o.stage !== 'won' },
        { label: 'Delete', onClick: () => setDialog('delete'), danger: true, hidden: !(o.canDelete || admin) },
      ]} crumbs={[
        { label: 'Projects', to: '/projects' },
        { label: o.projectName, to: '/projects/$id', params: { id: o.projectId } },
        { label: o.name },
      ]}>
        {o.canDelete || admin ? <button type="button" className="danger desk-only" onClick={() => setDialog('delete')}
          title={o.canDelete ? undefined : 'Its status has changed: normally it can only be dropped'}>Delete</button> : null}
      </PageHead>

      <div className="card summary opp-summary">
        <div className="line desk-only">
          <Badge text={masterName(meta, o.salesStatusId)} kind={o.stage === 'won' ? 'good' : o.stage === 'lost' ? 'bad' : o.stage === 'dropped' ? 'muted' : 'open'} />
          <span className="kv">{closed
            ? <><span className="k">{STAGE_LABEL[o.stage]}</span>{fmtMonth(o.outcomeMonth) || '–'}</>
            : <><span className="k">Expected</span>{fmtMonth(o.expectedConv) || '–'}</>}</span>
          {o.stage === 'won' && o.wonValueL != null ? <>
            <span className="kv"><span className="k">Won value</span><strong>{fmtL(o.wonValueL)}</strong></span>
            <span className="kv"><span className="k">Current</span>{fmtL(o.valueL)}</span>
          </> : <span className="kv"><span className="k">Value</span><strong>{fmtL(o.valueL)}</strong></span>}
          <span className="kv"><span className="k">Spec</span>{masterName(meta, o.specStatusId) || '–'}</span>
          {o.probability ? <span className="kv"><span className="k">Win probability</span><ProbBadge pct={o.probability.level.pct} /></span> : null}
        </div>
        <div className="bar">
          <button type="button" className="desk-only" onClick={() => setDetails((v) => !v)} aria-expanded={details}>{details ? 'Hide details ▴' : 'Details ▾'}</button>
          <div className="opp-value phone-only-flex"><span className="k">{o.stage === 'won' ? 'Current value' : 'Value'}</span><strong>{fmtL(o.valueL)}</strong></div>
          <button type="button" className="primary" onClick={() => setDialog('status')}>Change status</button>
          <button type="button" className="desk-only" onClick={() => setActivity(true)}>Activity <span className="count">{o.activity.length}</span></button>
          {canEdit ? <button type="button" className="desk-only" onClick={() => setDialog('edit')}>Edit details</button> : null}
          <button type="button" className="desk-only" onClick={() => setDialog('spa')} title="Special Price Approval sheet for rate approval">SPA</button>
          <button type="button" className="desk-only" onClick={() => setDialog('copy')} title="A new open opportunity with the same scope, for another applicator or distributor">Copy…</button>
          {o.stage === 'won' ? <Link className="btn desk-only" to="/oih/$id" params={{ id: o.id }}>Order in hand</Link> : null}
        </div>
        {details ? (
          <div className="details">
            <div className="facts">{facts.map(([k, v]) => <div key={k}><label>{k}</label><div>{v || '–'}</div></div>)}</div>
            {o.remarks ? <p style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}><span className="muted">Remarks: </span>{o.remarks}</p> : null}
            {o.probability ? (
              <div style={{ marginTop: 12 }}>
                <label>How the win probability is worked out (score {fmtNum(o.probability.score)})</label>
                <ul className="prob-parts">
                  {o.probability.parts.map((x) => <li key={x.label}>{x.label}: {x.points > 0 && x !== o.probability!.parts[0] ? '+' : ''}{fmtNum(x.points)}</li>)}
                </ul>
                <div className="hint">Under 20 → 10% Low · 20 to under 50 → 30% Medium · 50 or more → 70% High. Weightage is set in Masters → Win probability.</div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <AreasEditor key={`${o.id}-${String(o.updatedAt)}`} opportunity={o} onSaved={refresh} />

      {activity ? (
        <Drawer title="Activity" onClose={() => setActivity(false)}>
          <p className="muted" style={{ marginTop: 0 }}>Notes and changes on this opportunity. They also appear on the project.</p>
          <ActivityList items={o.activity} />
        </Drawer>
      ) : null}

      <NoteButton projectId={o.projectId} opportunityId={o.id} about={`the opportunity “${o.name}”`} onAdded={refresh} />

      {dialog === 'delete' ? <DeleteDialog what="opportunity" name={o.name} locked={!o.canDelete} onDelete={remove} onClose={() => setDialog(null)}
        gone={['its application areas and products', 'its SPAs', ...(o.stage === 'won' ? ['its Order in hand billing and projections'] : []), 'its notes (the project’s activity log keeps a “deleted” line)']} /> : null}
      {dialog === 'copy' ? (
        <Suspense fallback={<Modal title="Loading…" onClose={() => setDialog(null)}><Loading /></Modal>}>
          <Await promise={companies}>
            {(list) => <CopyDialog opportunity={o} companies={list} onClose={() => setDialog(null)}
              onDone={(id) => { setDialog(null); navigate({ to: '/opportunities/$id', params: { id } }) }} />}
          </Await>
        </Suspense>
      ) : null}
      {dialog === 'spa' ? <SpaDialog opportunityId={o.id} onClose={() => setDialog(null)} /> : null}
      {dialog === 'status' ? (
        <Modal title={`Change status · ${o.name}`} onClose={() => setDialog(null)} small>
          <StatusForm opportunity={o} onSaved={() => { setDialog(null); backToProject() }} onCancel={() => setDialog(null)} />
        </Modal>
      ) : dialog === 'edit' ? (
        <Suspense fallback={<Modal title="Loading…" onClose={() => setDialog(null)}><Loading /></Modal>}>
          <Await promise={companies}>
            {(list) => (
              <Modal title={`Edit · ${o.name}`} onClose={() => setDialog(null)}>
                <OpportunityForm projectId={o.projectId} opportunity={o} companies={list}
                  onSaved={() => { setDialog(null); backToProject() }} onCancel={() => setDialog(null)} />
              </Modal>
            )}
          </Await>
        </Suspense>
      ) : null}
    </div>
  )
}
