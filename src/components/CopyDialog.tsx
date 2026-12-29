// Copy: a new open opportunity under the same project with the same scope (areas, products, consumptions, rates),
// specification and competitors, for another applicator (PA) and / or distributor (PBA).
import { useState } from 'react'
import { CompanySelect, isApplicatorPartner, isDistributorPartner, type CompanyOption } from './Companies.tsx'
import { ErrorBox, Field, Modal, fmtNum, thisMonth, useFeedback } from './ui.tsx'
import { copyOpportunityFn } from '../lib/api.ts'
import { addMonths } from '../lib/oih.ts'
import type { OpportunityDetail } from '../server/services.ts'

export function CopyDialog({ opportunity: o, companies: initial, onClose, onDone }: {
  opportunity: OpportunityDetail; companies: CompanyOption[]; onClose: () => void; onDone: (id: number) => void
}) {
  const { toast } = useFeedback()
  const [companies, setCompanies] = useState(initial)
  const [applicatorId, setApplicatorId] = useState<number | null>(null)
  const [distributorId, setDistributorId] = useState<number | null>(null)
  const [expectedConv, setExpectedConv] = useState(o.stage === 'open' && o.expectedConv >= thisMonth() ? o.expectedConv : addMonths(thisMonth(), 2))
  const [typed, setTyped] = useState<string | null>(null) // the name, once the user has typed one
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nameOf = (id: number | null) => companies.find((c) => c.id === id)?.name ?? ''
  const base = o.applicatorName && o.name.endsWith(` – ${o.applicatorName}`) ? o.name.slice(0, -(o.applicatorName.length + 3)) : o.name
  const who = nameOf(applicatorId) || nameOf(distributorId)
  const name = typed ?? (who ? `${base} – ${who}` : `${base} (copy)`)

  const submit = async () => {
    setError(null)
    if (!applicatorId && !distributorId) return setError('Choose the applicator (PA) or the distributor (PBA) for the copy')
    if (!name.trim()) return setError('Opportunity name is required')
    setBusy(true)
    try {
      const r = await copyOpportunityFn({ data: { id: o.id, name, applicatorId, distributorId, expectedConv } })
      toast(`Copied as “${name}”`)
      onDone(r.id)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <Modal title={`Copy · ${o.name}`} onClose={onClose} small>
      <form onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); submit() }}>
        <p className="hint" style={{ marginTop: 0 }}>
          A new open opportunity under this project with the same application areas, products, consumptions and rates (₹{fmtNum(o.valueL)} L),
          specification and competitors. Choose who it is for. This opportunity doesn’t change.
        </p>
        <div className="form-grid">
          <CompanySelect kind="partner" name="copyApplicator" label="PA / Applicator" value={applicatorId} onChange={setApplicatorId}
            options={companies} onAdded={(c) => setCompanies((l) => [...l, c])} filter={isApplicatorPartner} preset={{ isApplicator: true }} />
          <CompanySelect kind="partner" name="copyDistributor" label="PBA / Distributor" value={distributorId} onChange={setDistributorId}
            options={companies} onAdded={(c) => setCompanies((l) => [...l, c])} filter={isDistributorPartner} preset={{ isDistributor: true }} />
          <div className="field wide">
            <label htmlFor="copy-name">Opportunity name *</label>
            <input id="copy-name" value={name} onChange={(e) => setTyped(e.target.value)} maxLength={120} />
          </div>
          <Field name="copyConv" label="Expected conversion month" type="month" required value={expectedConv} onChange={setExpectedConv} />
        </div>
        <ErrorBox error={error} />
        <div className="form-actions">
          <button type="button" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="primary" disabled={busy}>Copy</button>
        </div>
      </form>
    </Modal>
  )
}
