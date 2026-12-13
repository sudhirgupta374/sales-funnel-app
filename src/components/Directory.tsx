// Shared pieces for the Accounts and Channel pages: searchable list and edit dialog.
import { useState, type ReactNode } from 'react'
import { ErrorBox, Field, Modal, Table, useFeedback, useSubmit, type Column, type FieldProps } from './ui.tsx'
import { deleteDirectoryFn, saveDirectoryFn } from '../lib/api.ts'
import { ownerOptions, useIsManager, useMeta } from '../lib/session.ts'

type Kind = 'accounts' | 'channelPartners'
type Row = { id: number; name: string; ownerId: number; ownerName: string } & Record<string, any>

export function SearchableTable<T extends Row>({ rows, columns, onRow, empty }: {
  rows: T[]; columns: (Column<T> | false)[]; onRow: (r: T) => void; empty: ReactNode
}) {
  const [q, setQ] = useState('')
  const needle = q.trim().toLowerCase()
  const shown = needle ? rows.filter((r) => Object.values(r).some((v) => String(v ?? '').toLowerCase().includes(needle))) : rows
  return (
    <div>
      <div className="filters"><div className="field search"><input type="search" placeholder="Search…" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} /></div></div>
      <Table rows={shown} columns={columns} onRow={onRow} empty={needle ? 'No matches.' : empty} />
    </div>
  )
}

export function EditDialog({ kind, title, row, fields, onClose, onSaved }: {
  kind: Kind; title: string; row: Partial<Row>; fields: FieldProps[]; onClose: () => void; onSaved: () => void
}) {
  const meta = useMeta()
  const manager = useIsManager()
  const { toast, confirm } = useFeedback()
  const isNew = !row.id
  const readOnly = !isNew && !(manager || row.ownerId === meta.user.id)
  const { busy, error, onSubmit } = useSubmit(async (data) => {
    await saveDirectoryFn({ data: { kind, id: row.id ?? null, input: data } })
    toast(isNew ? 'Created' : 'Saved')
    onClose()
    onSaved()
  })
  const remove = async () => {
    if (!(await confirm(`Delete “${row.name}”?`))) return
    try {
      await deleteDirectoryFn({ data: { kind, id: row.id! } })
      toast('Deleted')
      onClose()
      onSaved()
    } catch (e) { toast((e as Error).message, 'error') }
  }
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={onSubmit}>
        <div className="form-grid">
          {fields.map((f) => <Field key={f.name} {...f} defaultValue={row[f.name]} disabled={readOnly} />)}
          {manager ? <Field name="ownerId" label="Owner" type="select" noBlank defaultValue={row.ownerId ?? meta.user.id}
            options={ownerOptions(meta, row.ownerId, row.ownerName)} disabled={readOnly} /> : null}
        </div>
        <ErrorBox error={error} />
        {readOnly ? <p className="muted">Only {row.ownerName} or a manager can edit this record.</p> : (
          <div className="form-actions">
            {!isNew ? <button type="button" className="danger" onClick={remove}>Delete</button> : null}
            <button type="submit" className="primary" disabled={busy}>{isNew ? 'Create' : 'Save'}</button>
          </div>
        )}
      </form>
    </Modal>
  )
}

export function accountFields(L: ReturnType<typeof useMeta>['lists']): FieldProps[] {
  return [
    { name: 'name', label: 'Client / account name', required: true },
    { name: 'accountType', label: 'Account type', type: 'select', options: L.accountTypes },
    { name: 'coverage', label: 'Account coverage', type: 'select', options: L.accountCoverage },
    { name: 'focusedSector', label: 'Focused sector', type: 'select', options: L.focusedSectors },
    { name: 'annualTurnoverCr', label: 'Annual turnover (crs)', type: 'number' },
    { name: 'city', label: 'City' },
    { name: 'state', label: 'State' },
    { name: 'hoLocation', label: 'Head office location' },
    { name: 'roLocation', label: 'Regional office location' },
    { name: 'contractsName', label: 'Contracts / tendering manager' },
    { name: 'contractsPhone', label: 'Contact no', type: 'tel' },
    { name: 'contractsEmail', label: 'Email', type: 'email' },
    { name: 'purchaseName', label: 'Purchase manager' },
    { name: 'purchasePhone', label: 'Contact no', type: 'tel' },
    { name: 'purchaseEmail', label: 'Email', type: 'email' },
    { name: 'designName', label: 'Design / quality manager' },
    { name: 'designPhone', label: 'Contact no', type: 'tel' },
    { name: 'designEmail', label: 'Email', type: 'email' },
    { name: 'remarks', label: 'Remarks', type: 'textarea', wide: true },
  ]
}

export function channelFields(L: ReturnType<typeof useMeta>['lists']): FieldProps[] {
  return [
    { name: 'name', label: 'Partner name', required: true },
    { name: 'partnerType', label: 'Type', type: 'select', options: L.channelTypes, hint: 'PBA = business associate / distributor, PA = applicator' },
    { name: 'majorSegment', label: 'Major segment', type: 'select', options: L.productSegments },
    { name: 'city', label: 'City' },
    { name: 'state', label: 'State' },
    { name: 'hoLocation', label: 'Head office location' },
    { name: 'annualTurnoverL', label: 'Annual business turnover (lacs)', type: 'number' },
    { name: 'annualPotentialL', label: 'Annual CC potential (lacs)', type: 'number' },
    { name: 'lySalesL', label: 'Our LY sales (lacs)', type: 'number' },
    { name: 'cyPlanL', label: 'Our CY plan (lacs)', type: 'number' },
    { name: 'ytdSalesL', label: 'Our YTD sales (lacs)', type: 'number' },
    { name: 'contact1Name', label: 'Key contact' },
    { name: 'contact1Phone', label: 'Contact number', type: 'tel' },
    { name: 'contact2Name', label: 'Key contact 2' },
    { name: 'contact2Phone', label: 'Contact number 2', type: 'tel' },
    { name: 'remarks', label: 'Remarks', type: 'textarea', wide: true },
  ]
}
