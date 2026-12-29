import { Link, createFileRoute, notFound, useNavigate, useRouter } from '@tanstack/react-router'
import { Fragment, useEffect, useState } from 'react'
import { StateCityFields } from '../../../components/StateCity.tsx'
import { z } from 'zod'
import { CompanyCreateDialog, RolePicker, companyFields } from '../../../components/Companies.tsx'
import { DataTable, parseTableState, stringifyTableState, type TableState } from '../../../components/DataTable.tsx'
import { PageHead } from '../../../components/PageHead.tsx'
import { Badge, ErrorBox, Field, ListToolbar, Loading, Modal, Table, fmtDate, useFeedback, useSubmit } from '../../../components/ui.tsx'
import { deleteContactFn, getCompanyFn, listCompaniesFn, saveContactFn, updateCompanyFn } from '../../../lib/api.ts'
import { COMPANY_KINDS, type CompanyKind } from '../../../lib/masters.ts'
import { masterName, useIsAdmin, useMeta } from '../../../lib/session.ts'

const search = z.object({ open: z.coerce.number().int().positive().optional().catch(undefined), t: z.string().max(4000).optional().catch(undefined) })

// One page for each company directory: /companies/account, /companies/consultant, /companies/partner
export const Route = createFileRoute('/_app/companies/$kind')({
  ssr: true,
  params: { parse: (p) => ({ kind: p.kind as CompanyKind }), stringify: (p) => ({ kind: p.kind }) },
  validateSearch: search,
  loader: ({ params }) => {
    if (!(params.kind in COMPANY_KINDS)) throw notFound()
    return listCompaniesFn({ data: { kind: params.kind } })
  },
  head: ({ params }) => ({ meta: [{ title: `${COMPANY_KINDS[params.kind]?.label ?? 'Directory'} · Sales Funnel` }] }),
  notFoundComponent: () => <div className="empty">Unknown directory. <Link to="/projects">Go to projects</Link></div>,
  component: Directory,
})

function Directory() {
  const rows = Route.useLoaderData()
  const { kind } = Route.useParams()
  const { open, t } = Route.useSearch()
  const meta = useMeta()
  const tableState = parseTableState(t)
  const setTableState = (st: TableState) => navigate({ search: (prev) => ({ ...prev, t: stringifyTableState(st) }), replace: true })
  const roleNames = (ids: number[] | null) => (ids ?? []).map((id) => masterName(meta, id)).filter(Boolean)
  const partnerType = (r: { isApplicator: boolean; isDistributor: boolean }) =>
    [r.isApplicator ? 'Applicator (PA)' : '', r.isDistributor ? 'Distributor (PBA)' : ''].filter(Boolean)
  const navigate = useNavigate({ from: Route.fullPath })
  const router = useRouter()
  const admin = useIsAdmin()
  const [adding, setAdding] = useState(false)
  const [q, setQ] = useState('')
  const [showInactive, setShowInactive] = useState(false)
  const def = COMPANY_KINDS[kind]
  const needle = q.trim().toLowerCase()
  const shown = rows.filter((r) => (showInactive || r.active) && (!needle || [r.name, r.city, r.state, r.remarks, r.sapCustomerCode].some((v) => (v ?? '').toLowerCase().includes(needle))))
  const setOpen = (id?: number) => navigate({ search: (prev) => ({ ...prev, open: id }), replace: true })

  return (
    <div>
      <PageHead title={def.label} info={`Anyone can add a ${def.one} and its contacts. ${admin ? 'As an admin you can edit and deactivate entries.' : 'Only admins can edit or deactivate entries.'}`}>
        <button type="button" className="primary" onClick={() => setAdding(true)}>+ New {def.one}</button>
      </PageHead>
      <ListToolbar search={{ value: q, onChange: setQ, placeholder: `Search ${def.label.toLowerCase()}, city, SAP code…` }}
        summary={needle || showInactive ? `${shown.length} of ${rows.length}` : `${shown.length} ${shown.length === 1 ? def.one : def.label.toLowerCase()}`}>
        <label className="check-inline"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show inactive</label>
      </ListToolbar>
      <DataTable rows={shown} state={tableState} onState={setTableState} onRow={(r) => setOpen(r.id)}
        empty={needle ? 'No matches.' : `No ${def.label.toLowerCase()} yet.`}
        columns={[
          { key: 'name', label: 'Name', sort: (r) => r.name.toLowerCase(),
            render: (r) => <div><strong>{r.name}</strong>{r.active ? null : <> <Badge text="Inactive" kind="bad" /></>}</div> },
          kind === 'account' && { key: 'type', label: 'Type', sort: (r) => r.accountType, filter: 'values', value: (r) => r.accountType, render: (r) => r.accountType },
          kind === 'consultant' && { key: 'roles', label: 'Roles', filter: 'values', value: (r) => roleNames(r.roleIds), render: (r) => roleNames(r.roleIds).join(', ') },
          kind === 'partner' && { key: 'ptype', label: 'Type', filter: 'values', value: (r) => partnerType(r), render: (r) => partnerType(r).join(' · ') },
          kind === 'account' && { key: 'coverage', label: 'Coverage', sort: (r) => r.coverage, filter: 'values', value: (r) => r.coverage, render: (r) => r.coverage },
          kind === 'account' && { key: 'sector', label: 'Focused sector', sort: (r) => r.focusedSector, filter: 'values', value: (r) => r.focusedSector, render: (r) => r.focusedSector },
          kind !== 'consultant' && { key: 'code', label: 'SAP code', sort: (r) => r.sapCustomerCode, render: (r) => r.sapCustomerCode },
          kind !== 'consultant' && { key: 'terms', label: 'Payment terms', filter: 'values', value: (r) => masterName(meta, r.paymentTermId), render: (r) => masterName(meta, r.paymentTermId) },
          kind === 'consultant' && { key: 'city', label: 'City', sort: (r) => r.city, filter: 'values', value: (r) => r.city, render: (r) => [r.city, r.state].filter(Boolean).join(', ') },
          { key: 'contacts', label: 'Contacts', num: true, sort: (r) => r.contactCount, render: (r) => r.contactCount },
          { key: 'by', label: 'Added by', sort: (r) => new Date(r.createdAt).getTime(), filter: 'values', value: (r) => r.createdByName ?? '',
            render: (r) => <div>{r.createdByName ?? '–'}<div className="muted">{fmtDate(r.createdAt)}</div></div> },
        ]} />
      {adding ? <CompanyCreateDialog kind={kind} onClose={() => setAdding(false)} onCreated={() => router.invalidate()} /> : null}
      {open ? <CompanyDialog id={open} onClose={() => setOpen(undefined)} onChanged={() => router.invalidate()} /> : null}
    </div>
  )
}

type CompanyDetail = Awaited<ReturnType<typeof getCompanyFn>>

function CompanyDialog({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const admin = useIsAdmin()
  const meta = useMeta()
  const { toast } = useFeedback()
  const [company, setCompany] = useState<CompanyDetail | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [contact, setContact] = useState<Partial<CompanyDetail['contacts'][number]> | null>(null)
  const [roleIds, setRoleIds] = useState<number[] | null>(null)
  const reload = () => getCompanyFn({ data: { id } }).then(setCompany).catch(() => setLoadError('This entry could not be loaded.'))
  useEffect(() => { reload() }, [id])

  const details = useSubmit(async (data) => {
    const saved = await updateCompanyFn({ data: { id, input: data } })
    toast(saved.active ? 'Saved' : `Saved · ${saved.name} is now inactive`)
    onChanged()
    onClose()
  })

  if (!company) return <Modal title="Loading…" onClose={onClose}>{loadError ? <ErrorBox error={loadError} /> : <Loading />}</Modal>
  const kind = company.kind as CompanyKind
  return (
    <Modal title={company.name} onClose={onClose}>
      <form onSubmit={details.onSubmit}>
        <fieldset disabled={!admin}>
          <legend>{COMPANY_KINDS[kind]?.one ?? kind}</legend>
          <div className="form-grid">
            {companyFields(kind, meta, company.paymentTermId).map((f) => f.name === 'name'
              ? <Fragment key={`name-${String(company.updatedAt)}`}><Field {...f} defaultValue={company.name} />
                {kind === 'consultant' ? <StateCityFields state={company.state} city={company.city} disabled={!admin} /> : null}</Fragment>
              : <Field key={`${f.name}-${String(company.updatedAt)}`} {...f} defaultValue={(company as any)[f.name]} />)}
            {kind === 'consultant' ? <RolePicker value={roleIds ?? company.roleIds ?? []} onChange={setRoleIds} disabled={!admin} /> : null}
            <Field key={`active-${String(company.updatedAt)}`} name="active" label="Active (shown in dropdowns)" type="checkbox" defaultValue={company.active} />
          </div>
        </fieldset>
        <ErrorBox error={details.error} />
        {admin ? <div className="form-actions"><button type="submit" className="primary" disabled={details.busy}>Save</button></div> : null}
      </form>

      <h3>Contacts</h3>
      {company.contacts.length ? (
        <Table rows={company.contacts} onRow={setContact} columns={[
          { label: 'Name', render: (c) => <strong>{c.name}</strong> },
          { label: 'Designation', render: (c) => c.designation },
          { label: 'Phone', render: (c) => c.phone },
          { label: 'Email', render: (c) => c.email },
        ]} />
      ) : <p className="muted">No contacts yet.</p>}
      <div className="form-actions"><button type="button" onClick={() => setContact({})}>+ Add contact</button></div>
      <p className="muted" style={{ fontSize: 12 }}>Added by {company.createdByName ?? '–'} on {fmtDate(company.createdAt)}</p>

      {contact ? <ContactDialog companyId={company.id} contact={contact} onClose={() => setContact(null)}
        onSaved={async () => { await reload(); onChanged() }} canDelete={admin} toast={toast} /> : null}
    </Modal>
  )
}

function ContactDialog({ companyId, contact, onClose, onSaved, canDelete, toast }: {
  companyId: number; contact: Partial<CompanyDetail['contacts'][number]>; onClose: () => void; onSaved: () => Promise<void>
  canDelete: boolean; toast: (m: string, k?: '' | 'error') => void
}) {
  const { confirm } = useFeedback()
  const isNew = !contact.id
  const { busy, error, onSubmit } = useSubmit(async (data) => {
    await saveContactFn({ data: { companyId, id: contact.id ?? null, input: data } })
    toast(isNew ? 'Contact added' : 'Contact saved')
    await onSaved()
    onClose()
  })
  const remove = async () => {
    if (!(await confirm(`Delete the contact “${contact.name}”?`))) return
    try {
      await deleteContactFn({ data: { id: contact.id! } })
      toast('Contact deleted')
      await onSaved()
      onClose()
    } catch (e) { toast((e as Error).message, 'error') }
  }
  return (
    <Modal title={isNew ? 'Add a contact' : contact.name!} onClose={onClose} small>
      <form onSubmit={onSubmit}>
        <div className="form-grid">
          <Field name="name" label="Name" required defaultValue={contact.name} />
          <Field name="designation" label="Designation" defaultValue={contact.designation} placeholder="e.g. Purchase manager" />
          <Field name="phone" label="Phone" type="tel" defaultValue={contact.phone} />
          <Field name="email" label="Email" type="email" defaultValue={contact.email} />
        </div>
        <ErrorBox error={error} />
        <div className="form-actions">
          {!isNew && canDelete ? <button type="button" className="danger" onClick={remove}>Delete</button> : null}
          <button type="submit" className="primary" disabled={busy}>{isNew ? 'Add contact' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  )
}
