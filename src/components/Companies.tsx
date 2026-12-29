// Company directories: the picker used on project/opportunity forms (with quick add) and the create dialog
// with the ~90% duplicate check.
import { Fragment, useEffect, useId, useState } from 'react'
import { StateCityFields } from './StateCity.tsx'
import { ErrorBox, Field, Modal, SearchSelect, useFeedback, useSubmit, type FieldProps } from './ui.tsx'
import { createCompanyFn, listCompanyOptionsFn, similarCompaniesFn } from '../lib/api.ts'
import { ACCOUNT_LISTS, COMPANY_KINDS, isEpcType, type CompanyKind } from '../lib/masters.ts'
import { masterOptions, mastersOf, useMeta } from '../lib/session.ts'
import type { Meta } from '../server/services.ts'

export type CompanyOption = {
  id: number; kind: string; name: string; active: boolean; sapCustomerCode?: string; paymentTermId?: number | null
  accountType?: string; isApplicator?: boolean; isDistributor?: boolean; roleIds?: number[]
}

/**
 * The fields of each directory. Accounts: name, type, coverage, sector, SAP code, payment terms.
 * Channel partners: name, SAP code, PA / PBA, payment terms. Consultants: name (state / city and roles added by the dialogs), remarks.
 */
export function companyFields(kind: CompanyKind, meta: Meta, paymentTermId?: number | null): FieldProps[] {
  const name: FieldProps = { name: 'name', label: 'Name', required: true }
  const code: FieldProps = { name: 'sapCustomerCode', label: 'SAP customer code' }
  const terms: FieldProps = { name: 'paymentTermId', label: 'Payment terms', type: 'select', options: masterOptions(meta, 'paymentTerm', paymentTermId),
    hint: 'Filled in on SPAs billed to them' }
  if (kind === 'account') return [
    name,
    { name: 'accountType', label: 'Account type', type: 'select', options: ACCOUNT_LISTS.accountTypes, hint: 'EPC and Contractor accounts can be picked as a project’s EPC / civil contractor' },
    { name: 'coverage', label: 'Coverage', type: 'select', options: ACCOUNT_LISTS.coverage },
    { name: 'focusedSector', label: 'Focused sector', type: 'select', options: ACCOUNT_LISTS.focusedSectors },
    code, terms,
  ]
  if (kind === 'partner') return [
    name, code,
    { name: 'isApplicator', label: 'Applicator (PA)', type: 'checkbox' },
    { name: 'isDistributor', label: 'Distributor (PBA)', type: 'checkbox' },
    terms,
  ]
  return [name, { name: 'remarks', label: 'Remarks', type: 'textarea', wide: true }]
}

/** Optional key contacts typed in while creating an account or channel partner. */
export type NewContact = { name: string; phone: string; email: string }
const blankContact = (): NewContact => ({ name: '', phone: '', email: '' })

function ContactRows({ rows, onChange }: { rows: NewContact[]; onChange: (rows: NewContact[]) => void }) {
  const set = (i: number, k: keyof NewContact, v: string) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)))
  return (
    <div className="field wide new-contacts">
      <label>Key contacts (optional)</label>
      {rows.map((r, i) => (
        <div className="contact-row" key={i}>
          <input aria-label="Contact name" placeholder="Name" value={r.name} onChange={(e) => set(i, 'name', e.target.value)} />
          <input aria-label="Phone number" placeholder="Phone number" type="tel" value={r.phone} onChange={(e) => set(i, 'phone', e.target.value)} />
          <input aria-label="Email ID" placeholder="Email ID" type="email" value={r.email} onChange={(e) => set(i, 'email', e.target.value)} />
          <button type="button" className="link" aria-label="Remove contact" onClick={() => onChange(rows.length > 1 ? rows.filter((_, j) => j !== i) : [blankContact()])}>✕</button>
        </div>
      ))}
      <button type="button" className="link" onClick={() => onChange([...rows, blankContact()])}>+ Add contact</button>
    </div>
  )
}

/** Consultant roles as tick chips (posted as a comma-separated `roleIds`). */
export function RolePicker({ value, onChange, disabled }: { value: number[]; onChange: (ids: number[]) => void; disabled?: boolean }) {
  const meta = useMeta()
  const roles = mastersOf(meta, 'consultantRole').filter((r) => r.active || value.includes(r.id))
  return (
    <div className="field wide">
      <label>Roles *</label>
      <input type="hidden" name="roleIds" value={value.join(',')} />
      <div className="chips">
        {roles.map((r) => (
          <label key={r.id} className={`chip ${value.includes(r.id) ? 'on' : ''}`}>
            <input type="checkbox" disabled={disabled} checked={value.includes(r.id)}
              onChange={(e) => onChange(e.target.checked ? [...value, r.id] : value.filter((x) => x !== r.id))} />
            {r.name}
          </label>
        ))}
      </div>
      <div className="hint">A consultant can have several roles; each role is a field on the project form.</div>
    </div>
  )
}

/** Does a company fit a picker? (e.g. only EPC / contractor accounts, only applicators, only architects) */
export type CompanyFilter = (c: CompanyOption) => boolean
export const isEpcAccount: CompanyFilter = (c) => c.kind === 'account' && isEpcType(c.accountType)
export const isApplicatorPartner: CompanyFilter = (c) => c.kind === 'partner' && !!c.isApplicator
export const isDistributorPartner: CompanyFilter = (c) => c.kind === 'partner' && !!c.isDistributor
export const hasRole = (roleId: number): CompanyFilter => (c) => c.kind === 'consultant' && (c.roleIds ?? []).includes(roleId)

/** Live list of existing names that look like `name` (same directory). */
export function useSimilar(load: (name: string) => Promise<{ name: string }[]>, name: string) {
  const [matches, setMatches] = useState<{ name: string; ownerName?: string; city?: string }[]>([])
  useEffect(() => {
    const n = name.trim()
    if (n.length < 3) { setMatches([]); return }
    let live = true
    const t = setTimeout(() => { load(n).then((m) => { if (live) setMatches(m) }).catch(() => {}) }, 350)
    return () => { live = false; clearTimeout(t) }
  }, [name])
  return matches
}

export function SimilarWarning({ matches, what }: { matches: { name: string; ownerName?: string; city?: string }[]; what: string }) {
  if (!matches.length) return null
  return (
    <div className="warn-box" role="alert">
      <strong>Similar {what} already exist.</strong> Check these before creating a new one:
      <ul>{matches.map((m) => <li key={m.name}>{m.name}{m.ownerName ? ` — owner: ${m.ownerName}` : m.city ? ` — ${m.city}` : ''}</li>)}</ul>
    </div>
  )
}

export function CompanyCreateDialog({ kind, initialName = '', preset = {}, onClose, onCreated }: {
  kind: CompanyKind; initialName?: string
  /** starting values, e.g. { accountType: 'EPC' }, { isApplicator: true }, { roleIds: [3] } */
  preset?: { accountType?: string; isApplicator?: boolean; isDistributor?: boolean; roleIds?: number[] }
  onClose: () => void; onCreated: (c: CompanyOption) => void
}) {
  const { toast } = useFeedback()
  const [name, setName] = useState(initialName)
  const meta = useMeta()
  const [roleIds, setRoleIds] = useState<number[]>(preset.roleIds ?? [])
  const [people, setPeople] = useState<NewContact[]>([blankContact()])
  const matches = useSimilar((n) => similarCompaniesFn({ data: { kind, name: n } }), name)
  const { busy, error, onSubmit } = useSubmit(async (data) => {
    const input = kind === 'consultant' ? data : { ...data, contacts: people.filter((p) => p.name.trim() || p.phone.trim() || p.email.trim()) }
    const c = await createCompanyFn({ data: { kind, input, allowDuplicate: matches.length > 0 } })
    toast(`${COMPANY_KINDS[kind].one[0].toUpperCase()}${COMPANY_KINDS[kind].one.slice(1)} added`)
    onCreated({ id: c.id, kind: c.kind, name: c.name, active: c.active, accountType: c.accountType, isApplicator: c.isApplicator, isDistributor: c.isDistributor,
      roleIds: c.roleIds, sapCustomerCode: c.sapCustomerCode, paymentTermId: c.paymentTermId })
    onClose()
  })
  return (
    <Modal title={`New ${COMPANY_KINDS[kind].one}`} onClose={onClose}>
      <form onSubmit={onSubmit}>
        <div className="form-grid">
          {companyFields(kind, meta).map((f) => f.name === 'name'
            ? <Fragment key="name"><Field {...f} value={name} onChange={setName} />{kind === 'consultant' ? <StateCityFields isNew /> : null}</Fragment>
            : <Field key={f.name} {...f} defaultValue={(preset as Record<string, unknown>)[f.name] as string | boolean | undefined} />)}
          {kind === 'consultant' ? <RolePicker value={roleIds} onChange={setRoleIds} /> : <ContactRows rows={people} onChange={setPeople} />}
        </div>
        <SimilarWarning matches={matches} what={COMPANY_KINDS[kind].label.toLowerCase()} />
        <ErrorBox error={error} />
        <div className="form-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={busy}>{matches.length ? 'Create anyway' : 'Create'}</button>
        </div>
      </form>
    </Modal>
  )
}

/** A company dropdown for one directory (optionally narrowed, e.g. to architects), with "+ New" to add one without leaving the form. */
export function CompanySelect({ kind, name, label, value, onChange, options, onAdded, required, disabled, filter, preset }: {
  kind: CompanyKind; name: string; label: string; value: number | null; onChange: (id: number | null) => void
  options: CompanyOption[]; onAdded: (c: CompanyOption) => void; required?: boolean; disabled?: boolean
  filter?: CompanyFilter; preset?: Parameters<typeof CompanyCreateDialog>[0]['preset']
}) {
  const id = useId()
  const [adding, setAdding] = useState(false)
  const list = options.filter((c) => c.kind === kind && (!filter || filter(c)) && (c.active || c.id === value))
  return (
    <div className="field">
      <label htmlFor={id}>{label}{required ? ' *' : ''}</label>
      <div className="with-button">
        <SearchSelect id={id} name={name} value={value == null ? '' : String(value)} required={required} disabled={disabled}
          options={list.map((c) => ({ value: String(c.id), label: c.active ? c.name : `${c.name} (inactive)` }))}
          onChange={(v) => onChange(v ? Number(v) : null)} />
        {disabled ? null : <button type="button" onClick={() => setAdding(true)} title={`Add a new ${COMPANY_KINDS[kind].one}`}>+ New</button>}
      </div>
      {adding ? <CompanyCreateDialog kind={kind} preset={preset} onClose={() => setAdding(false)} onCreated={(c) => { onAdded(c); onChange(c.id) }} /> : null}
    </div>
  )
}

/** Dropdown options for one directory, loaded when first needed (active entries that pass `filter`, plus `keep` ids). */
export function useCompanyOptions(kind: CompanyKind, keep: (number | null | undefined)[] = [], filter?: CompanyFilter) {
  const [list, setList] = useState<CompanyOption[] | null>(null)
  useEffect(() => {
    let live = true
    listCompanyOptionsFn().then((rows) => { if (live) setList(rows) }).catch(() => { if (live) setList([]) })
    return () => { live = false }
  }, [])
  return (list ?? []).filter((c) => c.kind === kind && ((c.active && (!filter || filter(c))) || keep.includes(c.id)))
    .map((c) => ({ value: String(c.id), label: c.active ? c.name : `${c.name} (inactive)` }))
}
