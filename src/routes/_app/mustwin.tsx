import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { PageHead } from '../../components/PageHead.tsx'
import { ErrorBox, Field, ListToolbar, Modal, Table, fmtMonth, fmtNum, matchesSearch, useFeedback, useSubmit } from '../../components/ui.tsx'
import { listProjectsFn, updateProjectFn } from '../../lib/api.ts'
import { masterName, useIsManager, useMeta } from '../../lib/session.ts'

export const Route = createFileRoute('/_app/mustwin')({
  ssr: true,
  loader: async () => {
    const [mustWin, open] = await Promise.all([listProjectsFn({ data: { mustWin: true } }), listProjectsFn({ data: { stage: 'open' } })])
    return { mustWin, candidates: open.filter((p) => !p.mustWin) }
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
  const [q, setQ] = useState('')
  const shown = mustWin.filter((r) => matchesSearch([r.name, r.accountName, r.ownerName, r.categoryName, r.ownerCluster].join(' '), q))
  const byCluster = new Map<string, typeof mustWin>()
  for (const p of shown) {
    const k = p.ownerCluster || 'No cluster'
    byCluster.set(k, [...(byCluster.get(k) ?? []), p])
  }
  const remove = async (id: number) => {
    try {
      await updateProjectFn({ data: { id, input: { mustWin: false } } })
      toast('Removed from the must-win list')
      router.invalidate()
    } catch (e) { toast((e as Error).message, 'error') }
  }
  return (
    <div>
      <PageHead title="Must-win projects" info={`Up to ${limit} projects per cluster. A project leaves the list automatically when it has no open opportunity left.`}>
        <button type="button" className="primary" disabled={!candidates.length} onClick={() => setAdding(true)}>+ Add<span className="phone-hide"> project</span></button>
      </PageHead>
      <ListToolbar search={{ value: q, onChange: setQ, placeholder: 'Search project, account, owner…' }}
        summary={q ? `${shown.length} of ${mustWin.length}` : `${mustWin.length} ${mustWin.length === 1 ? 'project' : 'projects'}`} />
      {byCluster.size ? [...byCluster].sort(([a], [b]) => a.localeCompare(b)).map(([cluster, rows]) => (
        <div className="section" key={cluster}>
          <h2>{cluster} <span className="muted" style={{ fontWeight: 400 }}>· {rows.length} of {limit}</span></h2>
          <Table rows={rows} footer columns={[
            { label: 'Owner', render: (r) => r.ownerName, footer: 'Total' },
            { label: 'Project', render: (r) => <div><Link to="/projects/$id" params={{ id: r.id }}>{r.name}</Link><div className="muted">{r.accountName}</div></div> },
            { label: 'Category', render: (r) => r.categoryName },
            { label: 'Segment', render: (r) => masterName(meta, r.businessSegmentId) },
            { label: 'Product segments', render: (r) => r.productSegmentIds.map((id) => masterName(meta, id)).join(', ') },
            { label: 'Open value (₹ L)', num: true, render: (r) => fmtNum(r.openValueL), footer: fmtNum(rows.reduce((s, r) => s + r.openValueL, 0)) },
            { label: 'Next conversion', render: (r) => fmtMonth(r.nextConv) },
            { label: '', render: (r) => <button type="button" className="link" onClick={() => remove(r.id)}>Remove</button> },
          ]} />
        </div>
      )) : (
        <div className="card"><p className="muted" style={{ margin: 0 }}>No must-win projects yet. Pick up to {limit} projects with open opportunities per cluster.</p></div>
      )}
      {adding ? <AddDialog candidates={candidates} onClose={() => setAdding(false)} onDone={() => router.invalidate()} /> : null}
    </div>
  )
}

function AddDialog({ candidates, onClose, onDone }: { candidates: { id: number; name: string; ownerName: string; openValueL: number }[]; onClose: () => void; onDone: () => void }) {
  const manager = useIsManager()
  const { toast } = useFeedback()
  const { busy, error, onSubmit } = useSubmit(async (data) => {
    await updateProjectFn({ data: { id: Number(data.id), input: { mustWin: true } } })
    toast('Added to the must-win list')
    onClose()
    onDone()
  })
  return (
    <Modal title="Add a must-win project" onClose={onClose} small>
      <form onSubmit={onSubmit}>
        <div className="form-grid">
          <Field name="id" label="Project with an open opportunity" type="select" required wide
            options={candidates.map((p) => [p.id, `${p.name}${manager ? ' — ' + p.ownerName : ''} (₹${fmtNum(p.openValueL)} L)`] as [number, string])} />
        </div>
        <ErrorBox error={error} />
        <div className="form-actions"><button className="primary" type="submit" disabled={busy}>Add to list</button></div>
      </form>
    </Modal>
  )
}
