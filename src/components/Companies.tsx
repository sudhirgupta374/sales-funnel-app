// Company directories: the picker used on project/opportunity forms (with quick add) and the create dialog
// with the ~90% duplicate check.
import { useEffect, useId, useState } from 'react'
import { ErrorBox, Field, Modal, SearchSelect, useFeedback, useSubmit, type FieldProps } from './ui.tsx'
import { createCompanyFn, listCompanyOptionsFn, similarCompaniesFn } from '../lib/api.ts'
import { accountTypeField, COMPANY_KINDS, type AccountField, type CompanyKind, type MasterKind } from '../lib/masters.ts'
import { masterOptions, mastersOf, useMeta } from '../lib/session.ts'
import type { Meta } from '../server/services.ts'

export type CompanyOption = {
  id: number; kind: string; name: string; active: boolean; sapCustomerCode?: string; paymentTermId?: number | null
  accountType?: string; isApplicator?: boolean; isDistributor?: boolean
}

/** Names from a master as select options (active ones, plus the current value if it was deactivated or isn't in the list). */
function nameOptions(meta: Meta, kind: MasterKind, current?: string | null, label?: (m: { name: string; parentId: number | null }) => string): [string, string][] {
  const rows = mastersOf(meta, kind)
  const opts: [string, string][] = rows.filter((m) => m.active || m.name.toLowerCase() === String(current ?? '').toLowerCase())
    .map((m) => [m.name, (label ? label(m) : m.name) + (m.active ? '' : ' (inactive)')])
  if (current && !rows.some((m) => m.name.toLowerCase() === current.toLowerCase())) opts.unshift([current, `${current} (not in the list)`])
  return opts
}

/**
 * The fields of each directory. Accounts: name, type, coverage, sector, offices, turnover, SAP code, payment terms.
 * Channel partners: name, SAP code, PA / PBA, payment terms, turnover.
 */
export function companyFields(kind: CompanyKind, meta: Meta, current: Partial<Record<string, any>> = {}): FieldProps[] {
  const name: FieldProps = { name: 'name', label: 'Name', required: true }
  const code: FieldProps = { name: 'sapCustomerCode', label: 'SAP customer code' }
  const terms: FieldProps = { name: 'paymentTermId', label: 'Payment terms', type: 'select', options: masterOptions(meta, 'paymentTerm', current.paymentTermId),
    hint: 'Filled in on SPAs billed to them' }
  const turnover: FieldProps = { name: 'turnoverCr', label: 'Annual turnover (₹ Cr)', type: 'number' }
  const stateName = (id: number | null) => (id ? meta.masters.find((m) => m.id === id)?.name ?? '' : '')
  const city = (m: { name: string; parentId: number | null }) => `${m.name} (${stateName(m.parentId)})`
  if (kind === 'account') return [
    name,
    { name: 'accountType', label: 'Account type', type: 'select', options: nameOptions(meta, 'accountType', current.accountType),
      hint: 'The type decides which project field the account can be picked in (EPC, Architect, PMC)' },
    { name: 'coverage', label: 'Coverage', type: 'select', options: nameOptions(meta, 'coverage', current.coverage) },
    { name: 'focusedSector', label: 'Focused sector', type: 'select', options: nameOptions(meta, 'focusedSector', current.focusedSector) },
    { name: 'headOffice', label: 'Head office', type: 'select', options: nameOptions(meta, 'city', current.headOffice, city) },
    { name: 'regionalOffice', label: 'Regional office', type: 'select', options: nameOptions(meta, 'city', current.regionalOffice, city) },
    turnover, code, terms,
  ]
  return [
    name, code,
    { name: 'isApplicator', label: 'Applicator (PA)', type: 'checkbox' },
    { name: 'isDistributor', label: 'Distributor (PBA)', type: 'checkbox' },
    terms, turnover,
  ]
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

/** Does a company fit a picker? (e.g. only EPC / contractor accounts, only applicators, only architects) */
export type CompanyFilter = (c: CompanyOption) => boolean
/** Accounts whose type feeds a project field (EPC / civil contractor, Architect, PMC). */
export const accountFor = (meta: Meta, field: AccountField): CompanyFilter => {
  const types = mastersOf(meta, 'accountType')
  return (c) => c.kind === 'account' && accountTypeField(types, c.accountType) === field
}
export const isApplicatorPartner: CompanyFilter = (c) => c.kind === 'partner' && !!c.isApplicator
export const isDistributorPartner: CompanyFilter = (c) => c.kind === 'partner' && !!c.isDistributor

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
  /** starting values, e.g. { accountType: 'EPC' }, { isApplicator: true } */
  preset?: { accountType?: string; isApplicator?: boolean; isDistributor?: boolean }
  onClose: () => void; onCreated: (c: CompanyOption) => void
}) {
  const { toast } = useFeedback()
  const [name, setName] = useState(initialName)
  const meta = useMeta()
  const [people, setPeople] = useState<NewContact[]>([blankContact()])
  const matches = useSimilar((n) => similarCompaniesFn({ data: { kind, name: n } }), name)
  const { busy, error, onSubmit } = useSubmit(async (data) => {
    const input = { ...data, contacts: people.filter((p) => p.name.trim() || p.phone.trim() || p.email.trim()) }
    const c = await createCompanyFn({ data: { kind, input, allowDuplicate: matches.length > 0 } })
    toast(`${COMPANY_KINDS[kind].one[0].toUpperCase()}${COMPANY_KINDS[kind].one.slice(1)} added`)
    onCreated({ id: c.id, kind: c.kind, name: c.name, active: c.active, accountType: c.accountType, isApplicator: c.isApplicator, isDistributor: c.isDistributor,
      sapCustomerCode: c.sapCustomerCode, paymentTermId: c.paymentTermId })
    onClose()
  })
  return (
    <Modal title={`New ${COMPANY_KINDS[kind].one}`} onClose={onClose}>
      <form onSubmit={onSubmit}>
        <div className="form-grid">
          {companyFields(kind, meta).map((f) => f.name === 'name'
            ? <Field key="name" {...f} value={name} onChange={setName} />
            : <Field key={f.name} {...f} defaultValue={(preset as Record<string, unknown>)[f.name] as string | boolean | undefined} />)}
          <ContactRows rows={people} onChange={setPeople} />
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
