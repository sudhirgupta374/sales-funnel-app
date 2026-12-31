// Split: give part of an opportunity's scope to another applicator, as a separate opportunity
// ("<name> – <applicator>") under the same project, with the same products, consumptions and rates.
// Works before winning (each applicator then gets its own SPA) and after (won value divided in proportion).
import { useEffect, useMemo, useState } from 'react'
import { CompanySelect, isApplicatorPartner, type CompanyOption } from './Companies.tsx'
import { ErrorBox, Modal, fmtNum, useFeedback } from './ui.tsx'
import { listCompanyOptionsFn, splitOpportunityFn } from '../lib/api.ts'
import { lineValueL } from '../lib/masters.ts'
import { masterName, useMeta } from '../lib/session.ts'
import type { OpportunityDetail } from '../server/services.ts'

export function SplitDialog({ opportunity: o, onClose, onDone }: { opportunity: OpportunityDetail; onClose: () => void; onDone: () => void }) {
  const meta = useMeta()
  const { toast } = useFeedback()
  const won = o.stage === 'won'
  const [companies, setCompanies] = useState<CompanyOption[]>([])
  useEffect(() => { listCompanyOptionsFn().then(setCompanies).catch(() => {}) }, [])
  const [applicatorId, setApplicatorId] = useState<number | null>(null)
  const [qty, setQty] = useState<Record<number, string>>({})
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const areaValue = (a: OpportunityDetail['areas'][number], q: number) => a.lines.reduce((s, l) => s + lineValueL(q, l.consumption, l.rate, l.packSize), 0)
  const given = (id: number) => { const v = Number(qty[id]); return qty[id]?.trim() && Number.isFinite(v) && v > 0 ? v : 0 }
  const moved = useMemo(() => o.areas.reduce((s, a) => s + areaValue(a, Math.min(given(a.id), a.qty)), 0), [qty, o.areas]) // eslint-disable-line react-hooks/exhaustive-deps
  const share = o.valueL > 0 ? moved / o.valueL : 0
  const newApplicator = companies.find((c) => c.id === applicatorId)?.name ?? ''
  const baseName = o.applicatorName && o.name.endsWith(` – ${o.applicatorName}`) ? o.name.slice(0, -(o.applicatorName.length + 3)) : o.name
  const newName = newApplicator ? `${baseName} – ${newApplicator}` : `${baseName} – <applicator>`
  const tooMuch = o.areas.find((a) => given(a.id) > a.qty)

  const submit = async () => {
    setError(null)
    if (!applicatorId) return setError('Choose the applicator for the part you are splitting off')
    if (applicatorId === o.applicatorId) return setError('Choose a different applicator from this opportunity’s own')
    if (tooMuch) return setError(`${masterName(meta, tooMuch.areaId)}: give at most ${fmtNum(tooMuch.qty)} ${masterName(meta, tooMuch.unitId)}`)
    if (!(moved > 0) && !o.areas.some((a) => given(a.id) > 0)) return setError('Give a quantity for at least one application area')
    if (won && !reason.trim()) return setError('Give a reason for splitting a won opportunity')
    setBusy(true)
    try {
      await splitOpportunityFn({ data: { id: o.id, applicatorId, reason: won ? reason : undefined,
        parts: o.areas.filter((a) => given(a.id) > 0).map((a) => ({ srcAreaId: a.id, qty: given(a.id) })) } })
      toast(`Split off as “${newName}”`)
      onDone()
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <Modal title="Split to another applicator" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); submit() }}>
        <p className="hint" style={{ marginTop: 0 }}>
          The part you give becomes a separate opportunity under this project, with the same products, consumptions and rates.
          {won ? ' It stays won; the won value and quotation value are divided in proportion, and it gets its own Order in hand.' : ' Each one then gets its own SPA and is won or lost on its own.'}
          {' '}A saved split can’t be merged back.
        </p>
        <div className="form-grid">
          <CompanySelect kind="partner" name="splitApplicator" label="Applicator for the new opportunity" required value={applicatorId} onChange={setApplicatorId}
            options={companies} onAdded={(c) => setCompanies((l) => [...l, c])} filter={isApplicatorPartner} preset={{ isApplicator: true }} />
        </div>
        <div className="table-wrap">
          <table className="lines">
            <thead><tr><th>Application area</th><th className="num">This opportunity</th><th className="num">Give to the new one</th><th className="num">Stays here</th><th /></tr></thead>
            <tbody>
              {o.areas.map((a) => {
                const unit = masterName(meta, a.unitId)
                const g = given(a.id)
                return (
                  <tr key={a.id}>
                    <td>{masterName(meta, a.areaId)}</td>
                    <td className="num nowrap">{fmtNum(a.qty)} {unit}</td>
                    <td className="num">
                      <div className="unit-input">
                        <input aria-label={`Quantity to give: ${masterName(meta, a.areaId)}`} type="number" inputMode="decimal" min={0} step="any" value={qty[a.id] ?? ''} placeholder="0"
                          onChange={(e) => setQty((q) => ({ ...q, [a.id]: e.target.value }))} className={g > a.qty ? 'bad' : undefined} />
                        <span className="muted">{unit}</span>
                      </div>
                    </td>
                    <td className="num nowrap">{g > a.qty ? <span className="bad-text">too much</span> : `${fmtNum(a.qty - g)} ${unit}`}</td>
                    <td><button type="button" className="link" onClick={() => setQty((q) => ({ ...q, [a.id]: String(a.qty) }))}>All</button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p>
          New opportunity: <strong>{newName}</strong> · ₹{fmtNum(moved)} L
          {won && o.wonValueL != null ? <> · won value ₹{fmtNum((o.wonValueL ?? 0) * share)} L</> : null}
          <br /><span className="muted">“{o.name}” keeps ₹{fmtNum(o.valueL - moved)} L.</span>
        </p>
        {won ? (
          <div className="field wide">
            <label htmlFor="split-reason">Reason *</label>
            <textarea id="split-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Client gave the podium to Badri Coatings" />
          </div>
        ) : null}
        <ErrorBox error={error} />
        <div className="form-actions">
          <button type="button" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="primary" disabled={busy}>Split</button>
        </div>
      </form>
    </Modal>
  )
}
