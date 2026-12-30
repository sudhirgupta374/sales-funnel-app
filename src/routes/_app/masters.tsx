import { createFileRoute, useNavigate, useRouter } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { PageHead } from '../../components/PageHead.tsx'
import { Badge, ErrorBox, Field, ListToolbar, Loading, Modal, Table, fmtDate, fmtNum, useFeedback, useSubmit } from '../../components/ui.tsx'
import { addProductFn, listAuditFn, saveWeightsFn, reviewProductFn, saveMasterFn, saveProductFn, setMasterActiveFn, similarProductsFn } from '../../lib/api.ts'
import { SimilarWarning, useSimilar } from '../../components/Companies.tsx'
import { CompetitorDialog } from '../../components/OpportunityForm.tsx'
import { DataTable } from '../../components/DataTable.tsx'
import { OrgEditor } from '../../components/OrgEditor.tsx'
import { FACTORS, FALLBACK_STATUS_BASE } from '../../lib/probability.ts'
import { MASTER_KIND_KEYS, MASTER_KINDS, parentKind, type MasterKind, type MasterKindDef } from '../../lib/masters.ts'
import { mastersSearch } from '../../lib/schemas.ts'
import { masterName, masterOptions, mastersOf, packLabel, productSegment, useIsAdmin, useMeta, type MasterRow, type ProductRow } from '../../lib/session.ts'

export const Route = createFileRoute('/_app/masters')({
  // Data-only SSR: everything comes from the layout's reference data; this screen renders in the browser.
  // Admins see every master; salespeople and managers see Products and Competitors, where they can add entries.
  ssr: 'data-only',
  pendingComponent: () => <Loading />,
  validateSearch: mastersSearch,
  head: () => ({ meta: [{ title: 'Masters · Sales Funnel' }] }),
  component: Masters,
})

type Tab = MasterKind | 'products' | 'history' | 'probability' | 'structure'
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

function Masters() {
  const { tab: raw } = Route.useSearch()
  const admin = useIsAdmin()
  const meta = useMeta()
  const navigate = useNavigate({ from: Route.fullPath })
  const pending = meta.products.filter((p) => !p.approved).length
  const tabs: [Tab, string][] = admin
    ? [['structure', 'Sales structure'], ...MASTER_KIND_KEYS.map((k) => [k, MASTER_KINDS[k].label] as [Tab, string]), ['probability', 'Win probability'], ['products', `Products${pending ? ` (${pending} to approve)` : ''}`], ['history', 'Change history']]
    : [['products', 'Products'], ['competitor', 'Competitors']]
  const tab = (tabs.some(([k]) => k === raw) ? raw : tabs[0][0]) as Tab
  return (
    <div>
      <PageHead title="Masters" />
      <div className="master-layout">
        <nav className="master-tabs" aria-label="Masters">
          {tabs.map(([k, label]) => (
            <button key={k} type="button" className={tab === k ? 'active' : ''} onClick={() => navigate({ search: { tab: k }, replace: true })}>{label}</button>
          ))}
        </nav>
        <div className="master-body">
          {tab === 'structure' ? <OrgEditor /> : tab === 'products' ? <Products /> : tab === 'history' ? <History /> : tab === 'probability' ? <WeightsEditor /> : <MasterList kind={tab} />}
        </div>
      </div>
    </div>
  )
}

function MasterList({ kind }: { kind: MasterKind }) {
  const meta = useMeta()
  const router = useRouter()
  const { toast } = useFeedback()
  const def: MasterKindDef = MASTER_KINDS[kind]
  const rows = mastersOf(meta, kind)
  const parent = parentKind(def)
  const [editing, setEditing] = useState<Partial<MasterRow> | null>(null)
  const toggle = async (r: MasterRow) => {
    try {
      await setMasterActiveFn({ data: { id: r.id, active: !r.active } })
      toast(r.active ? 'Deactivated' : 'Reactivated')
      router.invalidate()
    } catch (e) { toast((e as Error).message, 'error') }
  }
  const admin = useIsAdmin()
  const [addingComp, setAddingComp] = useState(false)
  const tagLabel = (v: string) => def.tag?.options.find(([k]) => k === v)?.[1] ?? v
  const shownRows = admin ? rows : rows.filter((r) => r.active)
  return (
    <div>
      <div className="page-head">
        <h2 style={{ margin: 0 }}>{def.label}</h2>
        {admin ? <button type="button" className="primary" onClick={() => setEditing({})}>+ Add {def.one}</button>
          : kind === 'competitor' ? <button type="button" className="primary" onClick={() => setAddingComp(true)}>+ Add competitor</button> : null}
      </div>
      {!admin && kind === 'competitor' ? <p className="muted">Anyone can add a competitor (similar names are flagged first). Only admins can rename or deactivate them.</p> : null}
      {addingComp ? <CompetitorDialog onClose={() => setAddingComp(false)} onCreated={() => router.invalidate()} /> : null}
      {def.hint ? <p className="muted">{def.hint}</p> : null}
      <Table rows={shownRows} empty="Nothing here yet." search={{ placeholder: `Search ${def.label.toLowerCase()}…`, text: (r) => [r.name, tagLabel(r.tag ?? '')].join(' ') }} columns={[
        { label: 'Name', render: (r) => <div><strong>{r.name}</strong>{r.locked ? <> <Badge text="Fixed" kind="muted" /></> : null}</div> },
        parent ? { label: cap(MASTER_KINDS[parent].one), render: (r) => masterName(meta, r.parentId) } : null,
        def.tag ? { label: def.tag.label, render: (r) => tagLabel(r.tag) } : null,
        def.unit ? { label: def.unit, render: (r) => masterName(meta, r.unitId) } : null,
        def.flag ? { label: def.flag, render: (r) => (r.flag ? '✓' : '') } : null,
        def.range ? { label: 'From (₹ Cr)', num: true, render: (r) => fmtNum(r.minValue) } : null,
        def.range ? { label: 'To (₹ Cr)', num: true, render: (r) => (r.maxValue == null ? 'and above' : fmtNum(r.maxValue)) } : null,
        admin && { label: 'Status', render: (r) => (r.active ? <Badge text="Active" kind="good" /> : <Badge text="Inactive" kind="bad" />) },
        admin && { label: '', render: (r) => r.locked ? <span className="muted">Can’t be changed</span> : (
          <span style={{ display: 'flex', gap: 12 }}>
            <button type="button" className="link" onClick={() => setEditing(r)}>Edit</button>
            <button type="button" className="link" onClick={() => toggle(r)}>{r.active ? 'Deactivate' : 'Reactivate'}</button>
          </span>
        ) },
      ]} />
      {editing ? <MasterDialog kind={kind} row={editing} onClose={() => setEditing(null)} onSaved={() => router.invalidate()} /> : null}
    </div>
  )
}

function MasterDialog({ kind, row, onClose, onSaved }: { kind: MasterKind; row: Partial<MasterRow>; onClose: () => void; onSaved: () => void }) {
  const meta = useMeta()
  const { toast } = useFeedback()
  const def: MasterKindDef = MASTER_KINDS[kind]
  const parent = parentKind(def)
  const isNew = !row.id
  const { busy, error, onSubmit } = useSubmit(async (data) => {
    await saveMasterFn({ data: { kind, id: row.id ?? null, input: data } })
    toast(isNew ? 'Added' : 'Saved')
    onClose()
    onSaved()
  })
  return (
    <Modal title={isNew ? `Add ${def.one}` : row.name!} onClose={onClose} small>
      <form onSubmit={onSubmit}>
        <div className="form-grid">
          <Field name="name" label="Name" required defaultValue={row.name} wide />
          {parent ? <Field name="parentId" label={cap(MASTER_KINDS[parent].one)} type="select" required wide
            options={masterOptions(meta, parent, row.parentId)} defaultValue={row.parentId} /> : null}
          {def.tag && kind !== 'salesStatus' ? <Field name="tag" label={def.tag.label} type="select" required options={def.tag.options} defaultValue={row.tag || (kind === 'lostReason' ? 'both' : undefined)} wide /> : null}
          {kind === 'salesStatus' ? <p className="hint" style={{ gridColumn: '1 / -1' }}>New statuses are in the Open stage. Won, Lost and Dropped are fixed.</p> : null}
          {def.unit ? <Field name="unitId" label={def.unit} type="select" wide
            options={masterOptions(meta, 'unit', row.unitId, (u) => u.tag !== 'product')} defaultValue={row.unitId} /> : null}
          {def.flag ? <Field name="flag" label={def.flag} type="checkbox" defaultValue={row.flag} wide /> : null}
          {def.range ? <>
            <Field name="minValue" label="From (₹ Cr, inclusive)" type="number" required defaultValue={row.minValue} />
            <Field name="maxValue" label="To (₹ Cr, exclusive)" type="number" defaultValue={row.maxValue} hint="Leave blank for “and above”" />
          </> : null}
        </div>
        <ErrorBox error={error} />
        <div className="form-actions"><button type="submit" className="primary" disabled={busy}>{isNew ? 'Add' : 'Save'}</button></div>
      </form>
    </Modal>
  )
}

function Products() {
  const meta = useMeta()
  const admin = useIsAdmin()
  const router = useRouter()
  const { toast, confirm } = useFeedback()
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<Partial<ProductRow> | null>(null)
  const [adding, setAdding] = useState(false)
  const needle = q.trim().toLowerCase()
  // Salespeople see approved, active products plus the ones they added that are waiting for approval.
  const visible = meta.products.filter((p) => admin || (p.approved && p.active) || (!p.approved && p.createdBy === meta.user.id))
  const rows = visible.filter((p) => !needle || [p.name, p.category2, p.focus, p.sapCode].some((v) => (v ?? '').toLowerCase().includes(needle)))
  const pending = meta.products.filter((p) => !p.approved)
  const review = async (p: ProductRow, approve: boolean) => {
    if (!approve && !(await confirm(`Reject “${p.name}”? It will be removed.`, 'Reject'))) return
    try {
      await reviewProductFn({ data: { id: p.id, approve } })
      toast(approve ? `“${p.name}” approved` : `“${p.name}” rejected`)
      router.invalidate()
    } catch (e) { toast((e as Error).message, 'error') }
  }
  return (
    <div>
      <div className="page-head">
        <h2 style={{ margin: 0 }}>Products ({visible.length})</h2>
        <button type="button" className="primary" onClick={() => (admin ? setEditing({}) : setAdding(true))}>+ Add product</button>
      </div>
      <p className="muted">
        Prices are the tentative list prices. The price per unit is the default on new product lines (salespeople can change it per line); quantities round up to whole packs.
        {admin ? '' : ' Products you add are checked against similar names and wait for an admin’s approval before they can be used.'}
      </p>
      {admin && pending.length ? (
        <div className="card section pending-card">
          <h3>Waiting for approval ({pending.length})</h3>
          <Table rows={pending} columns={[
            { label: 'Product', render: (p) => <strong>{p.name}</strong> },
            { label: 'Unit', render: (p) => masterName(meta, p.unitId) },
            { label: 'Rate (₹/unit)', num: true, render: (p) => fmtNum(p.rate) },
            { label: 'Category 1', render: (p) => masterName(meta, p.familyId) },
            { label: 'Added by', render: (p) => <div>{p.createdByName ?? '–'}<div className="muted">{fmtDate(p.createdAt)}</div></div> },
            { label: '', render: (p) => (
              <span style={{ display: 'flex', gap: 12 }}>
                <button type="button" className="link" onClick={() => setEditing(p)}>Check / edit</button>
                <button type="button" className="link" onClick={() => review(p, true)}>Approve</button>
                <button type="button" className="link danger-text" onClick={() => review(p, false)}>Reject</button>
              </span>
            ) },
          ]} />
        </div>
      ) : null}
      <ListToolbar search={{ value: q, onChange: setQ, placeholder: 'Search name or SAP code…' }} summary={q ? `${rows.length} of ${visible.length}` : undefined} />
      <DataTable rows={rows} onRow={admin ? setEditing : undefined} empty="No products match." columns={[
        { key: 'name', label: 'Product', sort: (p) => p.name.toLowerCase(), render: (p) => <div><strong>{p.name}</strong>
          {p.active ? null : <> <Badge text="Inactive" kind="bad" /></>}{p.approved ? null : <> <Badge text="Waiting for approval" kind="warn" /></>}</div> },
        { key: 'sap', label: 'SAP code', sort: (p) => p.sapCode ?? '', render: (p) => <span className="muted">{p.sapCode}</span> },
        { key: 'pack', label: 'Pack', filter: 'values', value: (p) => p.packType, render: (p) => <span className="nowrap">{packLabel(p.packSize, masterName(meta, p.unitId), p.packType)}</span> },
        { key: 'unit', label: 'Unit', filter: 'values', value: (p) => masterName(meta, p.unitId), render: (p) => masterName(meta, p.unitId) },
        { key: 'rate', label: 'Price per unit (₹)', num: true, sort: (p) => p.rate, filter: 'range', value: (p) => p.rate, render: (p) => fmtNum(p.rate) },
        { key: 'pp', label: 'Price per pack (₹)', num: true, sort: (p) => p.rate * p.packSize, render: (p) => fmtNum(p.rate * p.packSize) },
        { key: 'cat1', label: 'Category 1', sort: (p) => masterName(meta, p.familyId), filter: 'values', value: (p) => masterName(meta, p.familyId), render: (p) => masterName(meta, p.familyId) },
        { key: 'segment', label: 'Segment', filter: 'values', value: (p) => productSegment(meta, p)?.name ?? '', render: (p) => productSegment(meta, p)?.name },
        { key: 'cat2', label: 'Category 2', sort: (p) => p.category2, filter: 'values', value: (p) => p.category2, render: (p) => p.category2 },
        { key: 'vap', label: 'VAP', filter: 'values', value: (p) => (p.vap ? 'VAP' : 'No'), render: (p) => (p.vap ? 'VAP' : 'No') },
        { key: 'focus', label: 'Category', filter: 'values', value: (p) => p.focus, render: (p) => p.focus },
      ]} />
      {editing ? <ProductDialog product={editing} onClose={() => setEditing(null)} onSaved={() => router.invalidate()} /> : null}
      {adding ? <AddProductDialog onClose={() => setAdding(false)} onSaved={() => router.invalidate()} /> : null}
    </div>
  )
}

/** A salesperson adds a product: duplicate check as they type; it then waits for an admin's approval. */
function AddProductDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const meta = useMeta()
  const { toast } = useFeedback()
  const [name, setName] = useState('')
  const matches = useSimilar((n) => similarProductsFn({ data: { name: n } }), name)
  const { busy, error, onSubmit } = useSubmit(async (data) => {
    await addProductFn({ data: { input: { ...data, name }, allowDuplicate: matches.length > 0 } })
    toast('Product sent to the admin for approval')
    onClose()
    onSaved()
  })
  return (
    <Modal title="Add a product" onClose={onClose}>
      <form onSubmit={onSubmit}>
        <div className="form-grid">
          <Field name="name" label="Material description" required wide value={name} onChange={setName} />
          <Field name="sapCode" label="SAP code (if known)" />
          <Field name="packType" label="Pack type" placeholder="BAG, PAC, ROL…" />
          <Field name="packSize" label="Pack size" type="number" required />
          <Field name="unitId" label="Unit (pack unit)" type="select" required options={masterOptions(meta, 'unit', null, (u) => u.tag !== 'area')} />
          <Field name="rate" label="Price per unit (₹)" type="number" required />
          <Field name="familyId" label="Category 1 (product family)" type="select" required options={masterOptions(meta, 'productFamily')} />
          <Field name="category2" label="Category 2" />
          <Field name="vap" label="Value-added product (VAP)" type="checkbox" />
          <Field name="focus" label="Category" type="select" options={['Focus Products', 'Star Products', 'Fighter Products']} />
        </div>
        <SimilarWarning matches={matches} what="products" />
        <p className="hint">An admin approves the product before it can be picked on opportunities.</p>
        <ErrorBox error={error} />
        <div className="form-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={busy}>{matches.length ? 'Send anyway' : 'Send for approval'}</button>
        </div>
      </form>
    </Modal>
  )
}

function ProductDialog({ product, onClose, onSaved }: { product: Partial<ProductRow>; onClose: () => void; onSaved: () => void }) {
  const meta = useMeta()
  const { toast } = useFeedback()
  const isNew = !product.id
  const { busy, error, onSubmit } = useSubmit(async (data) => {
    await saveProductFn({ data: { id: product.id ?? null, input: data } })
    toast(isNew ? 'Product added' : 'Saved')
    onClose()
    onSaved()
  })
  const category2 = [...new Set(meta.products.map((p) => p.category2).filter(Boolean))].sort()
  return (
    <Modal title={isNew ? 'Add a product' : product.name!} onClose={onClose}>
      <form onSubmit={onSubmit}>
        <div className="form-grid">
          <Field name="name" label="Material description" required defaultValue={product.name} wide />
          <Field name="sapCode" label="SAP code" defaultValue={product.sapCode} />
          <Field name="packType" label="Pack type" defaultValue={product.packType} placeholder="BAG, PAC, ROL…" />
          <Field name="packSize" label="Pack size" type="number" required defaultValue={product.packSize ?? 1} />
          <Field name="unitId" label="Unit (pack unit)" type="select" required options={masterOptions(meta, 'unit', product.unitId, (u) => u.tag !== 'area')} defaultValue={product.unitId} />
          <Field name="rate" label="Price per unit (₹)" type="number" required defaultValue={product.rate} hint="Price per pack = price per unit × pack size" />
          <Field name="familyId" label="Category 1 (product family)" type="select" required options={masterOptions(meta, 'productFamily', product.familyId)} defaultValue={product.familyId}
            hint="The product segment comes from the family" />
          <Field name="category2" label="Category 2" list="category2-list" defaultValue={product.category2} />
          <Field name="vap" label="Value-added product (VAP)" type="checkbox" defaultValue={product.vap} />
          <Field name="focus" label="Category" type="select" options={['Focus Products', 'Star Products', 'Fighter Products']} defaultValue={product.focus} />
          {!isNew ? <Field name="active" label="Active (offered on new product lines)" type="checkbox" defaultValue={product.active} /> : null}
        </div>
        <datalist id="category2-list">{category2.map((c) => <option key={c} value={c} />)}</datalist>
        <ErrorBox error={error} />
        <div className="form-actions"><button type="submit" className="primary" disabled={busy}>{isNew ? 'Add product' : 'Save'}</button></div>
      </form>
    </Modal>
  )
}

type AuditRow = Awaited<ReturnType<typeof listAuditFn>>[number]

function History() {
  const [rows, setRows] = useState<AuditRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { listAuditFn().then(setRows).catch((e) => setError((e as Error).message)) }, [])
  if (error) return <ErrorBox error={error} />
  if (!rows) return <Loading />
  const describe = (r: AuditRow) => {
    if (!r.changes) return ''
    try {
      const c = JSON.parse(r.changes) as Record<string, unknown>
      return Object.entries(c).map(([k, v]) => Array.isArray(v) ? `${k}: ${v[0] ?? '–'} → ${v[1] ?? '–'}` : `${k}: ${v ?? '–'}`).join('; ')
    } catch { return r.changes }
  }
  return (
    <div>
      <h2>Change history</h2>
      <p className="muted">The latest 300 changes to masters, directories, contacts and products.</p>
      <Table rows={rows} empty="No changes recorded yet." search={{ placeholder: 'Search who, what…', text: (r) => [r.userName, r.label, r.changes].join(' ') }} columns={[
        { label: 'When', render: (r) => fmtDate(r.at) },
        { label: 'Who', render: (r) => r.userName ?? '–' },
        { label: 'What', render: (r) => r.label },
        { label: 'Action', render: (r) => r.action },
        { label: 'Details', render: (r) => <span className="muted" style={{ fontSize: 12 }}>{describe(r)}</span> },
      ]} />
    </div>
  )
}

/** Win probability weightage: base % per open sales status, points per specification status and the other factors. */
function WeightsEditor() {
  const meta = useMeta()
  const router = useRouter()
  const { toast } = useFeedback()
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(meta.weights).map(([k, v]) => [k, String(v)])))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const statuses = mastersOf(meta, 'salesStatus').filter((x) => x.tag === 'open' && x.active)
  const specs = mastersOf(meta, 'specStatus').filter((x) => x.active)
  const dirty = Object.entries(values).some(([k, v]) => String(meta.weights[k] ?? '') !== v) || Object.keys(meta.weights).some((k) => !(k in values))
  const input = (key: string, fallback: number) => (
    <input type="number" step="any" className="weight-input" aria-label={key} value={values[key] ?? String(fallback)}
      onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))} />
  )
  const save = async () => {
    setError(null); setBusy(true)
    try {
      const entries = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim() !== '').map(([k, v]) => [k, Number(v)]))
      await saveWeightsFn({ data: { entries } })
      toast('Weightage saved')
      router.invalidate()
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  const groups = [...new Set(FACTORS.map((f) => f.group))]
  return (
    <div>
      <div className="page-head"><h2 style={{ margin: 0 }}>Win probability</h2></div>
      <p className="muted">
        Each open opportunity starts from its sales status’s base %, then the points below are added or taken away.
        The total is shown as one of three levels: <strong>10% Low</strong> (under 20), <strong>30% Medium</strong> (20 to under 50) and <strong>70% High</strong> (50 or more).
      </p>
      <div className="grid two">
        <div className="card">
          <h3>Base % by sales status</h3>
          <table className="weights"><tbody>
            {statuses.map((x) => <tr key={x.id}><td>{x.name}</td><td className="num">{input(`status:${x.id}`, FALLBACK_STATUS_BASE)} %</td></tr>)}
          </tbody></table>
          <p className="hint">Won is always 100%, Lost and Dropped 0%.</p>
          <h3 style={{ marginTop: 16 }}>Specification status</h3>
          <table className="weights"><tbody>
            {specs.map((x) => <tr key={x.id}><td>{x.name}</td><td className="num">{input(`spec:${x.id}`, 0)} points</td></tr>)}
          </tbody></table>
        </div>
        <div className="card">
          <h3>Other factors</h3>
          <table className="weights"><tbody>
            {groups.map((g) => [
              <tr key={g} className="group"><td colSpan={2}>{g}</td></tr>,
              ...FACTORS.filter((f) => f.group === g).map((f) => <tr key={f.key}><td>{f.label}</td><td className="num">{input(f.key, f.def)} points</td></tr>),
            ])}
          </tbody></table>
          <p className="hint">Use negative numbers to take points away.</p>
        </div>
      </div>
      <ErrorBox error={error} />
      <div className="form-actions">
        <button type="button" onClick={() => setValues(Object.fromEntries(Object.entries(meta.weights).map(([k, v]) => [k, String(v)])))} disabled={busy || !dirty}>Discard changes</button>
        <button type="button" className="primary" onClick={save} disabled={busy}>Save weightage</button>
      </div>
    </div>
  )
}
