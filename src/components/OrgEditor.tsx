// Masters → Sales structure (admins): the levels (Country › Zone › … › Territory), the tree of entries, and which levels
// feed the reports. Moving an entry moves everything under it, and the people placed there.
import { useRouter } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { PageHead } from './PageHead.tsx'
import { Badge, ErrorBox, Field, ListToolbar, Modal, SearchSelect, matchesSearch, useFeedback, useSubmit } from './ui.tsx'
import { deleteOrgLevelFn, moveOrgLevelFn, saveOrgLevelFn, saveOrgSettingsFn, saveOrgUnitFn, setOrgUnitActiveFn } from '../lib/api.ts'
import { useMeta } from '../lib/session.ts'

type Meta = ReturnType<typeof useMeta>
type Unit = Meta['org']['units'][number]
type Level = Meta['org']['levels'][number]

export function OrgEditor() {
  const meta = useMeta()
  const org = meta.org
  const router = useRouter()
  const { toast, confirm } = useFeedback()
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<{ unit?: Unit; parent?: Unit | null; levelId?: number } | null>(null)
  const [levelDialog, setLevelDialog] = useState<{ level?: Level } | null>(null)
  const rank = (lid: number) => org.levels.findIndex((l) => l.id === lid)
  const levelName = (lid: number) => org.levels.find((l) => l.id === lid)?.name ?? ''
  const people = (uid: number) => meta.users.filter((u) => u.active && u.unitId === uid)
  const children = (pid: number | null) => org.units.filter((u) => (u.parentId ?? null) === pid).sort((a, b) => rank(a.levelId) - rank(b.levelId) || a.sortOrder - b.sortOrder)
  const run = async (f: () => Promise<unknown>, done: string) => {
    try { await f(); toast(done); await router.invalidate() } catch (e) { toast((e as Error).message, 'error') }
  }

  // Search: matching entries, with the entries above them so the tree still reads
  const visible = useMemo(() => {
    if (!q.trim()) return null
    const keep = new Set<number>()
    for (const u of org.units.filter((x) => matchesSearch(`${x.name} ${people(x.id).map((p) => p.name).join(' ')}`, q))) {
      let cur: Unit | undefined = u
      for (let g = 0; cur && g < 50; g++) { keep.add(cur.id); cur = org.units.find((x) => x.id === cur!.parentId) }
    }
    return keep
  }, [q, org.units]) // eslint-disable-line react-hooks/exhaustive-deps

  const Node = ({ u, depth }: { u: Unit; depth: number }) => {
    if (visible && !visible.has(u.id)) return null
    const kids = children(u.id)
    const below = org.levels[rank(u.levelId) + 1]
    const who = people(u.id)
    return (
      <>
        <div className={`org-row ${u.active ? '' : 'inactive'}`} style={{ paddingLeft: 10 + depth * 22 }}>
          <span className="org-name">{u.name}</span>
          <Badge text={levelName(u.levelId)} kind="muted" />
          {u.active ? null : <Badge text="Inactive" kind="bad" />}
          {who.length ? <span className="muted org-people" title={who.map((p) => p.name).join(', ')}>· {who.map((p) => p.name).join(', ')}</span> : null}
          <span className="spacer" />
          {below && u.active ? <button type="button" className="link small" onClick={() => setEditing({ parent: u, levelId: below.id })}>+ Add {below.name.toLowerCase()}</button> : null}
          <button type="button" className="link small" onClick={() => setEditing({ unit: u })}>Edit / move</button>
          <button type="button" className="link small" onClick={() => run(() => setOrgUnitActiveFn({ data: { id: u.id, active: !u.active } }), u.active ? 'Deactivated' : 'Reactivated')}>
            {u.active ? 'Deactivate' : 'Reactivate'}</button>
        </div>
        {kids.map((k) => <Node key={k.id} u={k} depth={depth + 1} />)}
      </>
    )
  }

  const top = org.levels[0]
  return (
    <div>
      <PageHead title="Masters · Sales structure">
        {top ? <button type="button" className="primary" onClick={() => setEditing({ parent: null, levelId: top.id })}>+ Add<span className="phone-hide"> {top.name.toLowerCase()}</span></button> : null}
      </PageHead>

      <div className="card org-levels">
        <strong>Levels</strong>
        <div className="org-level-list">
          {org.levels.map((l, i) => (
            <span key={l.id} className="org-level">
              <span className="muted">{i + 1}</span> {l.name}
              <span className="muted"> ({org.units.filter((u) => u.levelId === l.id).length})</span>
              <button type="button" className="link small" disabled={i === 0} title="Move up" onClick={() => run(() => moveOrgLevelFn({ data: { id: l.id, dir: -1 } }), 'Level moved')}>↑</button>
              <button type="button" className="link small" disabled={i === org.levels.length - 1} title="Move down" onClick={() => run(() => moveOrgLevelFn({ data: { id: l.id, dir: 1 } }), 'Level moved')}>↓</button>
              <button type="button" className="link small" onClick={() => setLevelDialog({ level: l })}>Rename</button>
              <button type="button" className="link small danger-text" onClick={async () => { if (await confirm(`Remove the level “${l.name}”?`, 'Remove')) run(() => deleteOrgLevelFn({ data: { id: l.id } }), 'Level removed') }}>✕</button>
              {i < org.levels.length - 1 ? <span className="muted"> ›</span> : null}
            </span>
          ))}
          <button type="button" className="link small" onClick={() => setLevelDialog({})}>+ Add level</button>
        </div>
        <div className="hint">The last level ({org.levels[org.levels.length - 1]?.name ?? '–'}) is what salespeople are given in Team & settings. A level can be removed once it has no entries.</div>
      </div>

      <ReportLevels />

      <ListToolbar search={{ value: q, onChange: setQ, placeholder: 'Search an entry or a person…' }}
        summary={`${org.units.filter((u) => u.active).length} entries · ${meta.users.filter((u) => u.active && u.unitId).length} people placed`} />
      <div className="card org-tree">
        {children(null).length ? children(null).map((u) => <Node key={u.id} u={u} depth={0} />) : <p className="muted" style={{ margin: 0 }}>Nothing yet.</p>}
      </div>

      {editing ? <UnitDialog {...editing} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await router.invalidate() }} /> : null}
      {levelDialog ? <LevelDialog level={levelDialog.level} onClose={() => setLevelDialog(null)} onSaved={async () => { setLevelDialog(null); await router.invalidate() }} /> : null}
    </div>
  )
}

function UnitDialog({ unit, parent, levelId, onClose, onSaved }: { unit?: Unit; parent?: Unit | null; levelId?: number; onClose: () => void; onSaved: () => void }) {
  const meta = useMeta()
  const org = meta.org
  const { toast } = useFeedback()
  const [level, setLevel] = useState(String(unit?.levelId ?? levelId ?? org.levels[0]?.id ?? ''))
  const [parentId, setParentId] = useState(String(unit?.parentId ?? parent?.id ?? ''))
  const rank = (lid: number) => org.levels.findIndex((l) => l.id === lid)
  // A parent must be on a higher level; an entry can't go under itself or its own entries
  const below = (u: Unit) => { for (let p: Unit | undefined = u, g = 0; p && g < 50; g++) { if (unit && p.id === unit.id) return true; p = org.units.find((x) => x.id === p!.parentId) } return false }
  const parents = org.units.filter((u) => u.active && rank(u.levelId) < rank(Number(level)) && !below(u))
    .map((u) => ({ value: String(u.id), label: u.path, group: org.levels.find((l) => l.id === u.levelId)?.name }))
  const { busy, error, onSubmit } = useSubmit(async (data) => {
    await saveOrgUnitFn({ data: { id: unit?.id ?? null, name: String(data.name ?? ''), levelId: Number(level), parentId: parentId ? Number(parentId) : null } })
    toast(unit ? 'Saved' : 'Added')
    onSaved()
  })
  return (
    <Modal title={unit ? `Edit · ${unit.name}` : `Add a ${org.levels.find((l) => String(l.id) === level)?.name.toLowerCase() ?? 'entry'}`} onClose={onClose} small>
      <form onSubmit={onSubmit}>
        <div className="form-grid">
          <Field name="name" label="Name" required wide defaultValue={unit?.name} />
          <Field name="level" label="Level" type="select" noBlank value={level} onChange={(v) => { setLevel(v); setParentId('') }}
            options={org.levels.map((l) => [String(l.id), l.name] as [string, string])} />
          <div className="field">
            <label htmlFor="org-parent">Sits under</label>
            <SearchSelect id="org-parent" value={parentId} onChange={setParentId} options={parents} placeholder={rank(Number(level)) === 0 ? '— top level —' : '— choose —'} />
          </div>
        </div>
        {unit ? <p className="hint">Moving it moves everything under it, and the people placed there; reports follow straight away.</p> : null}
        <ErrorBox error={error} />
        <div className="form-actions"><button type="button" onClick={onClose} disabled={busy}>Cancel</button><button type="submit" className="primary" disabled={busy}>Save</button></div>
      </form>
    </Modal>
  )
}

function LevelDialog({ level, onClose, onSaved }: { level?: Level; onClose: () => void; onSaved: () => void }) {
  const org = useMeta().org
  const { toast } = useFeedback()
  const [position, setPosition] = useState(String(Math.max(0, org.levels.length - 1)))
  const { busy, error, onSubmit } = useSubmit(async (data) => {
    await saveOrgLevelFn({ data: { id: level?.id ?? null, name: String(data.name ?? ''), position: Number(position) } })
    toast(level ? 'Level renamed' : 'Level added')
    onSaved()
  })
  return (
    <Modal title={level ? `Rename level · ${level.name}` : 'Add a level'} onClose={onClose} small>
      <form onSubmit={onSubmit}>
        <div className="form-grid">
          <Field name="name" label="Level name" required wide defaultValue={level?.name} placeholder="e.g. Area" />
          {level ? null : <Field name="position" label="Goes above" type="select" noBlank value={position} onChange={setPosition} wide
            options={[...org.levels.map((l, i) => [String(i), l.name] as [string, string]), [String(org.levels.length), '(at the bottom)']]} />}
        </div>
        {level ? null : <p className="hint">Existing entries stay where they are; move them under the new level’s entries when ready.</p>}
        <ErrorBox error={error} />
        <div className="form-actions"><button type="button" onClick={onClose} disabled={busy}>Cancel</button><button type="submit" className="primary" disabled={busy}>Save</button></div>
      </form>
    </Modal>
  )
}

function ReportLevels() {
  const meta = useMeta()
  const org = meta.org
  const router = useRouter()
  const { toast } = useFeedback()
  const [subs, setSubs] = useState<number[]>(org.subtotalLevelIds)
  const options = org.levels.map((l) => [String(l.id), l.name] as [string, string])
  const { busy, error, onSubmit } = useSubmit(async (data) => {
    await saveOrgSettingsFn({ data: { regionLevelId: Number(data.regionLevelId) || null, clusterLevelId: Number(data.clusterLevelId) || null, subtotalLevelIds: subs } })
    toast('Report levels saved')
    await router.invalidate()
  })
  return (
    <form className="card org-report" onSubmit={onSubmit}>
      <strong>Reports</strong>
      <div className="filters" style={{ marginTop: 8 }}>
        <Field name="regionLevelId" label="“Region” (Excel log, SPA)" type="select" defaultValue={org.regionLevelId ?? ''} options={options} />
        <Field name="clusterLevelId" label="“Cluster” (Excel log, Dashboard, must win)" type="select" defaultValue={org.clusterLevelId ?? ''} options={options} />
        <div className="field">
          <label>Dashboard subtotals</label>
          <div className="chips">{org.levels.slice(0, -1).map((l) => (
            <label key={l.id} className="check-inline"><input type="checkbox" checked={subs.includes(l.id)}
              onChange={(e) => setSubs((x) => (e.target.checked ? [...x, l.id] : x.filter((y) => y !== l.id)))} /> {l.name}</label>
          ))}</div>
        </div>
        <button type="submit" className="primary" disabled={busy}>Save</button>
      </div>
      <ErrorBox error={error} />
    </form>
  )
}
