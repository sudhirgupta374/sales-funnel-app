import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { PageHead } from '../../components/PageHead.tsx'
import { ErrorBox, Field, Modal, Table, fmtMonth, fmtNum, useFeedback, useSubmit } from '../../components/ui.tsx'
import { listDealsFn, updateDealFn } from '../../lib/api.ts'
import { useIsManager, useMeta } from '../../lib/session.ts'

export const Route = createFileRoute('/_app/mustwin')({
  ssr: true,
  loader: async () => {
    const [mustWin, open] = await Promise.all([listDealsFn({ data: { mustWin: true } }), listDealsFn({ data: { status: 'open' } })])
    return { mustWin, candidates: open.filter((d) => !d.mustWin) }
  },
  head: () => ({ meta: [{ title: 'Must win · Sales Funnel' }] }),
  component: MustWin,
})

function MustWin() {
  const { mustWin, candidates } = Route.useLoaderData()
  const meta = useMeta()
  const router = useRouter()
  const { toast } = useFeedback()
  const [adding, setAdding] = useState(false)
  const limit = meta.mustWinLimit
  const byCluster = new Map<string, typeof mustWin>()
  for (const d of mustWin) {
    const k = d.ownerCluster || 'No cluster'
    byCluster.set(k, [...(byCluster.get(k) ?? []), d])
  }
  const remove = async (id: number) => {
    try {
      await updateDealFn({ data: { id, input: { mustWin: false } } })
      toast('Removed from must-win list')
      router.invalidate()
    } catch (e) { toast((e as Error).message, 'error') }
  }
  return (
    <div>
      <PageHead title="Must-win projects">
        <button type="button" className="primary" disabled={!candidates.length} onClick={() => setAdding(true)}>+ Add project</button>
      </PageHead>
      <p className="muted" style={{ marginTop: -8 }}>Up to {limit} projects per cluster for current-year conversion. Won or lost deals leave the list automatically.</p>
      {byCluster.size ? [...byCluster].sort(([a], [b]) => a.localeCompare(b)).map(([cluster, rows]) => (
        <div className="section" key={cluster}>
          <h2>{cluster} <span className="muted" style={{ fontWeight: 400 }}>· {rows.length} of {limit}</span></h2>
          <Table rows={rows} footer columns={[
            { label: 'Salesperson', render: (r) => r.ownerName, footer: 'Total' },
            { label: 'Project', render: (r) => <div><Link to="/deals/$id" params={{ id: r.id }}>{r.projectName}</Link><div className="muted">{r.clientName}</div></div> },
            { label: 'Segment', render: (r) => r.businessSegment },
            { label: 'Sub-segment', render: (r) => r.subSegment },
            { label: 'Spec status', render: (r) => r.specStatus },
            { label: 'Product segment', render: (r) => r.productSegment },
            { label: 'Material (L)', num: true, render: (r) => fmtNum(r.materialValueL), footer: fmtNum(rows.reduce((s, r) => s + (r.materialValueL || 0), 0)) },
            { label: 'Conv month', render: (r) => fmtMonth(r.expectedConv) },
            { label: 'Support required', render: (r) => r.supportRequired },
            { label: '', render: (r) => <button type="button" className="link" onClick={() => remove(r.id)}>Remove</button> },
          ]} />
        </div>
      )) : (
        <div className="card"><p className="muted" style={{ margin: 0 }}>No must-win projects yet. Pick up to {limit} open deals per cluster that the team must convert this year.</p></div>
      )}
      {adding ? <AddDialog candidates={candidates} onClose={() => setAdding(false)} onDone={() => router.invalidate()} /> : null}
    </div>
  )
}

function AddDialog({ candidates, onClose, onDone }: { candidates: { id: number; projectName: string; ownerName: string; materialValueL: number }[]; onClose: () => void; onDone: () => void }) {
  const manager = useIsManager()
  const { toast } = useFeedback()
  const { busy, error, onSubmit } = useSubmit(async (data) => {
    await updateDealFn({ data: { id: Number(data.id), input: { mustWin: true, supportRequired: data.supportRequired } } })
    toast('Added to must-win list')
    onClose()
    onDone()
  })
  return (
    <Modal title="Add a must-win project" onClose={onClose} small>
      <form onSubmit={onSubmit}>
        <div className="form-grid">
          <Field name="id" label="Open deal" type="select" required wide
            options={candidates.map((d) => [d.id, `${d.projectName}${manager ? ' — ' + d.ownerName : ''} (₹${fmtNum(d.materialValueL)} L)`] as [number, string])} />
          <Field name="supportRequired" label="Support required" placeholder="e.g. Pricing, technical presentation" wide />
        </div>
        <ErrorBox error={error} />
        <div className="form-actions"><button className="primary" type="submit" disabled={busy}>Add to list</button></div>
      </form>
    </Modal>
  )
}
