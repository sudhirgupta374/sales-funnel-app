import { useState } from 'react'
import { StateCityFields } from './StateCity.tsx'
import { CompanySelect, SimilarWarning, hasRole, isEpcAccount, useSimilar, type CompanyOption } from './Companies.tsx'
import { ErrorBox, Field, fmtNum, useFeedback, useSubmit } from './ui.tsx'
import { createProjectFn, similarProjectsFn, updateProjectFn } from '../lib/api.ts'
import { categoryFor, minProjectCost } from '../lib/masters.ts'
import { masterOptions, mastersOf, ownerOptions, useIsManager, useMeta } from '../lib/session.ts'
import type { ProjectDetail } from '../server/services.ts'

/** The project form, for new and existing projects. */
export function ProjectForm({ project, companies: initialCompanies, defaultAccount, onSaved, onCancel }: {
  project?: ProjectDetail; companies: CompanyOption[]; defaultAccount?: number
  onSaved: (id: number) => void; onCancel?: () => void
}) {
  const meta = useMeta()
  const manager = useIsManager()
  const { toast } = useFeedback()
  const isNew = !project
  const [companies, setCompanies] = useState(initialCompanies)
  const added = (c: CompanyOption) => setCompanies((list) => [...list, c])
  const [name, setName] = useState(project?.name ?? '')
  const [cost, setCost] = useState(project?.costCr != null ? String(project.costCr) : '')
  const [segment, setSegment] = useState(project?.businessSegmentId ? String(project.businessSegmentId) : '')
  const [sub, setSub] = useState(project?.subSegmentId ? String(project.subSegmentId) : '')
  const [ids, setIds] = useState({ accountId: project?.accountId ?? defaultAccount ?? null, epcId: project?.epcId ?? null })
  const setId = (k: keyof typeof ids) => (v: number | null) => setIds((s) => ({ ...s, [k]: v }))
  // One consultant field per consultant role (Architect, PMC, …), from the admin master.
  const roles = mastersOf(meta, 'consultantRole').filter((r) => r.active || project?.consultants.some((c) => c.roleId === r.id))
  const [consultants, setConsultants] = useState<Record<number, number | null>>(
    Object.fromEntries((project?.consultants ?? []).map((c) => [c.roleId, c.companyId])))

  const nameChanged = isNew || name.trim().toLowerCase() !== project!.name.toLowerCase()
  const matches = useSimilar((n) => similarProjectsFn({ data: { name: n, exceptId: project?.id } }), nameChanged ? name : '')
  const ranges = mastersOf(meta, 'projectCategory')
  const min = minProjectCost(ranges)
  const costNum = cost === '' ? null : Number(cost)
  const category = categoryFor(costNum, ranges)

  const { busy, error, onSubmit } = useSubmit(async (data) => {
    const input = { ...data, allowDuplicate: matches.length > 0 }
    const saved = isNew ? await createProjectFn({ data: input }) : await updateProjectFn({ data: { id: project!.id, input } })
    toast(isNew ? 'Project created' : 'Saved')
    onSaved(saved.id)
  })

  return (
    <form onSubmit={onSubmit}>
      <fieldset>
        <legend>Project</legend>
        <div className="form-grid">
          <Field name="name" label="Project name" required value={name} onChange={setName} wide />
          <CompanySelect kind="account" name="accountId" label="Account" required value={ids.accountId} onChange={setId('accountId')} options={companies} onAdded={added} />
          <Field name="projectTypeId" label="Project type" type="select" required options={masterOptions(meta, 'projectType', project?.projectTypeId)} defaultValue={project?.projectTypeId} />
          <Field name="costCr" label="Project cost (₹ Cr)" type="number" required value={cost} onChange={setCost}
            hint={costNum != null && costNum < min ? <span className="bad-text">Must be at least ₹{fmtNum(min)} Cr</span>
              : category ? <>Category: <strong>{category.name}</strong></> : `Minimum ₹${fmtNum(min)} Cr`} />
          <Field name="projectStatusId" label="Project status" type="select" options={masterOptions(meta, 'projectStatus', project?.projectStatusId)} defaultValue={project?.projectStatusId} />
          <Field name="businessSegmentId" label="Business segment" type="select" required options={masterOptions(meta, 'businessSegment', project?.businessSegmentId)}
            value={segment} onChange={(v) => { setSegment(v); setSub('') }} />
          <Field name="subSegmentId" label="Business sub-segment" type="select" required value={sub} onChange={setSub}
            options={masterOptions(meta, 'subSegment', project?.subSegmentId, (m) => String(m.parentId) === segment)} />
          <CompanySelect kind="account" name="epcId" label="EPC / Civil contractor" value={ids.epcId} onChange={setId('epcId')} options={companies} onAdded={added}
            filter={isEpcAccount} preset={{ accountType: 'EPC' }} />
          {roles.map((r) => (
            <CompanySelect key={r.id} kind="consultant" name={`consultant_${r.id}`} label={r.name} value={consultants[r.id] ?? null}
              onChange={(v) => setConsultants((s) => ({ ...s, [r.id]: v }))} options={companies} onAdded={added}
              filter={hasRole(r.id)} preset={{ roleIds: [r.id] }} />
          ))}
          <Field name="location" label="Location" required defaultValue={project?.location} placeholder="Site / locality, e.g. Worli" />
          <StateCityFields state={project?.state} city={project?.city} isNew={isNew} />
          <Field name="contactName" label="Key contact person" defaultValue={project?.contactName} />
          <Field name="contactPhone" label="Contact number" type="tel" defaultValue={project?.contactPhone} />
          {manager ? <Field name="ownerId" label="Owner (salesperson)" type="select" noBlank defaultValue={project?.ownerId ?? meta.user.id}
            options={ownerOptions(meta, project?.ownerId, project?.ownerName)} /> : null}
          {!isNew ? <Field name="mustWin" label={`Must-win project (max ${meta.mustWinLimit} per cluster; needs an open opportunity)`} type="checkbox" wide defaultValue={project.mustWin} /> : null}
          <Field name="remarks" label="Remarks" type="textarea" wide defaultValue={project?.remarks} />
        </div>
      </fieldset>
      <SimilarWarning matches={matches} what="projects" />
      <ErrorBox error={error} />
      <div className="form-actions">
        {onCancel ? <button type="button" onClick={onCancel}>Cancel</button> : null}
        <button className="primary" type="submit" disabled={busy}>{isNew ? (matches.length ? 'Create anyway' : 'Create project') : (matches.length ? 'Save anyway' : 'Save changes')}</button>
      </div>
    </form>
  )
}
