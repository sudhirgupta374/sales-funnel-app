// Application areas with their product lines for one opportunity (area typed once, products nested).
// Product qty = area qty × consumption; value (₹ L) = product qty × rate ÷ 1,00,000.
// Saved areas show read-only; "Edit" unlocks them so nobody changes them by accident. All areas are saved together.
// <AreasGrid> (the editable grid) is also used for the awarded quantities when an opportunity is won.
import { useMemo, useState } from 'react'
import { SplitDialog } from './SplitDialog.tsx'
import { ErrorBox, Modal, SearchSelect, fmtNum, useFeedback, type SelectOption } from './ui.tsx'
import { saveAreasFn } from '../lib/api.ts'
import { linePacks, lineQty, lineValueL } from '../lib/masters.ts'
import { masterById, masterName, masterOptions, mastersOf, packLabel, useMeta, useProductLabel } from '../lib/session.ts'
import type { OpportunityDetail } from '../server/services.ts'

export type Line = { key: number; productId: string; consumption: string; rate: string; packSize: number; srcLineId?: number }
export type Area = { key: number; areaId: string; qty: string; unitId: string; lines: Line[]; srcAreaId?: number }

let nextKey = 1
const blankLine = (): Line => ({ key: nextKey++, productId: '', consumption: '', rate: '', packSize: 1 })
export const num = (s: string) => (s.trim() === '' ? NaN : Number(s))

/** Editable rows from saved areas; each row remembers which saved area / line it came from. */
export function fromDetail(o: OpportunityDetail): Area[] {
  return o.areas.map((a) => ({
    key: nextKey++, areaId: String(a.areaId), qty: String(a.qty), unitId: String(a.unitId), srcAreaId: a.id,
    lines: a.lines.map((l) => ({ key: nextKey++, productId: String(l.productId), consumption: String(l.consumption), rate: String(l.rate), packSize: l.packSize, srcLineId: l.id })),
  }))
}

/** What the server expects (blank rate = the product's master rate). */
export function toPayload(areas: Area[]) {
  return areas.map((a) => ({
    areaId: Number(a.areaId), qty: num(a.qty), unitId: Number(a.unitId), srcAreaId: a.srcAreaId ?? null,
    lines: a.lines.filter((l) => l.productId).map((l) => ({
      productId: Number(l.productId), consumption: num(l.consumption), rate: l.rate.trim() === '' ? null : num(l.rate), srcLineId: l.srcLineId ?? null,
    })),
  }))
}

const lineValue = (a: Area, l: Line) => {
  const v = lineValueL(num(a.qty), num(l.consumption), num(l.rate), l.packSize)
  return Number.isFinite(v) ? v : 0
}
export const gridValue = (areas: Area[]) => areas.reduce((s, a) => s + a.lines.reduce((x, l) => x + lineValue(a, l), 0), 0)

/** The editable grid of areas and product lines. */
export function AreasGrid({ areas, onChange, totalLabel = 'Opportunity value' }: {
  areas: Area[]; onChange: (fn: (list: Area[]) => Area[]) => void; totalLabel?: string
}) {
  const meta = useMeta()
  const products = meta.products
  const productById = useMemo(() => new Map(products.map((p) => [String(p.id), p])), [products])
  const productLabel = useProductLabel()
  const families = useMemo(() => mastersOf(meta, 'productFamily'), [meta])
  const areaUnitOptions = (keep?: string): SelectOption[] =>
    masterOptions(meta, 'unit', keep ? Number(keep) : null, (u) => u.tag !== 'product').map(([v, label]) => ({ value: String(v), label }))
  const fallbackUnit = String(mastersOf(meta, 'unit').find((u) => u.active && u.tag !== 'product')?.id ?? '')
  const areaOptions = (keep: string): SelectOption[] =>
    masterOptions(meta, 'applicationArea', keep ? Number(keep) : null).map(([v, label]) => ({ value: String(v), label }))
  const productOptions = (keep: string): SelectOption[] => families.flatMap((f) => products
    .filter((p) => p.familyId === f.id && ((p.active && p.approved) || String(p.id) === keep))
    .map((p) => ({ value: String(p.id), label: `${productLabel(p)}${p.active ? '' : ' (inactive)'}`, group: f.name })))

  const setArea = (key: number, patch: Partial<Area>) => onChange((list) => list.map((a) => (a.key === key ? { ...a, ...patch } : a)))
  const pickArea = (key: number, areaId: string) => {
    const unit = masterById(meta, Number(areaId))?.unitId
    setArea(key, unit ? { areaId, unitId: String(unit) } : { areaId })
  }
  const setLine = (areaKey: number, lineKey: number, patch: Partial<Line>) =>
    onChange((list) => list.map((a) => (a.key !== areaKey ? a : { ...a, lines: a.lines.map((l) => (l.key === lineKey ? { ...l, ...patch } : l)) })))
  const addArea = () => onChange((list) => [...list, { key: nextKey++, areaId: '', qty: '', unitId: fallbackUnit, lines: [blankLine()] }])
  const removeArea = (key: number) => onChange((list) => list.filter((a) => a.key !== key))
  const addLine = (areaKey: number) => onChange((list) => list.map((a) => (a.key === areaKey ? { ...a, lines: [...a.lines, blankLine()] } : a)))
  const removeLine = (areaKey: number, lineKey: number) =>
    onChange((list) => list.map((a) => (a.key === areaKey ? { ...a, lines: a.lines.filter((l) => l.key !== lineKey) } : a)))
  const areaValue = (a: Area) => a.lines.reduce((s, l) => s + lineValue(a, l), 0)

  return (
    <>
      {!areas.length ? <div className="card"><p className="muted" style={{ margin: 0 }}>No application areas. Add one below.</p></div> : null}
      {areas.map((a, ai) => {
        const areaUnit = masterName(meta, Number(a.unitId))
        return (
          <div className="card area" key={a.key}>
            <div className="area-head">
              <span className="area-no">{ai + 1}</span>
              <SearchSelect ariaLabel="Application area" placeholder="— application area —" value={a.areaId} options={areaOptions(a.areaId)} onChange={(v) => pickArea(a.key, v)} />
              <input aria-label="Area quantity" type="number" min={0} step="any" placeholder="Area qty" value={a.qty}
                onChange={(e) => setArea(a.key, { qty: e.target.value })} />
              <SearchSelect className="unit" ariaLabel="Area unit" noBlank value={a.unitId} options={areaUnitOptions(a.unitId)} onChange={(v) => setArea(a.key, { unitId: v })} />
              <span className="spacer" />
              <strong>₹{fmtNum(areaValue(a))} L</strong>
              <button type="button" className="link danger-text" onClick={() => removeArea(a.key)}>Remove area</button>
            </div>
            <div className="table-wrap">
              <table className="lines">
                <thead>
                  <tr>
                    <th>Product</th><th>Pack</th><th className="num">Consumption</th><th className="num">Quantity (whole packs)</th>
                    <th className="num">Price per unit (₹)</th><th className="num">Price per pack (₹)</th><th className="num">Value (₹ L)</th><th />
                  </tr>
                </thead>
                <tbody>
                  {a.lines.map((l) => {
                    const p = productById.get(l.productId)
                    const unit = p ? masterName(meta, p.unitId) : ''
                    const packs = linePacks(num(a.qty), num(l.consumption), l.packSize)
                    const listRate = p?.rate
                    const rate = num(l.rate)
                    return (
                      <tr key={l.key}>
                        <td className="product-cell">
                          <SearchSelect ariaLabel="Product" placeholder="— choose a product —" value={l.productId} options={productOptions(l.productId)}
                            onChange={(v) => { const np = productById.get(v); setLine(a.key, l.key, { productId: v, rate: np ? String(np.rate) : '', packSize: np?.packSize || 1 }) }} />
                        </td>
                        <td className="muted nowrap">{p ? packLabel(p.packSize, unit, p.packType) : ''}</td>
                        <td className="num">
                          <div className="unit-input">
                            <input aria-label="Consumption" type="number" min={0} step="any" value={l.consumption} disabled={!p}
                              onChange={(e) => setLine(a.key, l.key, { consumption: e.target.value })} />
                            <span className="muted">{p ? `${unit}/${areaUnit}` : ''}</span>
                          </div>
                        </td>
                        <td className="num">{p && Number.isFinite(packs) && packs > 0
                          ? <>{fmtNum(packs, 0)} {p.packType || 'packs'}<div className="hint">{fmtNum(packs * l.packSize)} {unit}</div></> : ''}</td>
                        <td className="num">
                          <input aria-label="Price per unit" type="number" min={0} step="any" value={l.rate} disabled={!p}
                            onChange={(e) => setLine(a.key, l.key, { rate: e.target.value })} />
                          {p && listRate != null && rate !== listRate ? <div className="hint">List ₹{fmtNum(listRate)}</div> : null}
                        </td>
                        <td className="num">{p && Number.isFinite(rate) ? fmtNum(rate * l.packSize) : ''}</td>
                        <td className="num"><strong>{p ? fmtNum(lineValue(a, l)) : ''}</strong></td>
                        <td><button type="button" className="link" aria-label="Remove product" onClick={() => removeLine(a.key, l.key)}>✕</button></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <button type="button" className="link" onClick={() => addLine(a.key)}>+ Add product</button>
          </div>
        )
      })}
      <div className="areas-foot">
        <button type="button" onClick={addArea}>+ Add application area</button>
        <span className="spacer" />
        <span>{totalLabel}: <strong>₹{fmtNum(gridValue(areas))} L</strong></span>
      </div>
    </>
  )
}

export function AreasEditor({ opportunity, onSaved }: { opportunity: OpportunityDetail; onSaved: () => void }) {
  const meta = useMeta()
  const { toast, confirm } = useFeedback()
  const closed = opportunity.stage === 'lost' || opportunity.stage === 'dropped' // won ones stay editable, with a reason
  const won = opportunity.stage === 'won'
  const [reason, setReason] = useState('')
  const [editing, setEditing] = useState(false)
  const [areas, setAreas] = useState<Area[]>(() => fromDetail(opportunity))
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const productById = useMemo(() => new Map(meta.products.map((p) => [String(p.id), p])), [meta.products])
  const productLabel = useProductLabel()
  const [splitting, setSplitting] = useState(false)

  const change = (fn: (list: Area[]) => Area[]) => { setAreas(fn); setDirty(true) }
  const startEdit = (withNewArea = false) => {
    const rows = fromDetail(opportunity)
    const unit = String(mastersOf(meta, 'unit').find((u) => u.active && u.tag !== 'product')?.id ?? '')
    setAreas(withNewArea ? [...rows, { key: nextKey++, areaId: '', qty: '', unitId: unit, lines: [blankLine()] }] : rows)
    setDirty(withNewArea)
    setReason('')
    setError(null)
    setEditing(true)
  }
  const cancel = async () => {
    if (dirty && !(await confirm('Discard your changes to the application areas?', 'Discard'))) return
    setAreas(fromDetail(opportunity)); setDirty(false); setError(null); setEditing(false)
  }
  // A won opportunity: Save first asks why the scope is changing (a popup), then saves.
  const [asking, setAsking] = useState(false)
  const [reasonError, setReasonError] = useState<string | null>(null)
  const save = async () => {
    if (won && !asking) { setReasonError(null); setAsking(true); return }
    setError(null); setReasonError(null)
    setBusy(true)
    try {
      if (won && !reason.trim()) throw new Error('Give a reason for changing the scope of a won opportunity')
      await saveAreasFn({ data: { id: opportunity.id, areas: toPayload(areas), changeReason: won ? reason : undefined } })
      setAsking(false)
      setDirty(false)
      setEditing(false)
      toast('Application areas saved')
      onSaved()
    } catch (e) {
      if (won) setReasonError((e as Error).message)
      else setError((e as Error).message)
    } finally { setBusy(false) }
  }

  const head = (
    <div className="section-head">
      <h2>Application areas & products</h2>
      {closed || editing ? null : (
        <div className="actions" style={{ display: 'flex', gap: 8 }}>
          {opportunity.areas.length ? <button type="button" onClick={() => setSplitting(true)}
            title="Give part of this scope to another applicator, as a separate opportunity">Split…</button> : null}
          {opportunity.areas.length ? <button type="button" onClick={() => startEdit()}>Edit</button> : null}
          <button type="button" className="primary" onClick={() => startEdit(true)}>+ Add area</button>
        </div>
      )}
    </div>
  )

  if (editing) {
    return (
      <div className="areas">
        {head}
        <AreasGrid areas={areas} onChange={change} />
        {won && asking ? (
          <Modal title="Why is the scope changing?" onClose={() => setAsking(false)} small>
            <form onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); save() }}>
              <p className="hint" style={{ marginTop: 0 }}>This opportunity is won. The change and your reason go into the activity log; the value at award
                ({`₹${fmtNum(opportunity.wonValueL ?? 0)} L`}) stays as it was.</p>
              <div className="field wide">
                <label htmlFor="scope-reason">Reason *</label>
                <textarea id="scope-reason" rows={3} autoFocus required value={reason} onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Client added the podium; consumption revised after trials" />
              </div>
              <ErrorBox error={reasonError} />
              <div className="form-actions">
                <button type="button" onClick={() => setAsking(false)} disabled={busy}>Back to editing</button>
                <button type="submit" className="primary" disabled={busy || !reason.trim()}>Save changes</button>
              </div>
            </form>
          </Modal>
        ) : null}
        <ErrorBox error={error} />
        <div className="form-actions sticky-actions">
          {dirty ? <span className="muted">Unsaved changes</span> : null}
          <button type="button" onClick={cancel} disabled={busy}>Cancel</button>
          <button type="button" className="primary" onClick={save} disabled={!dirty || busy}>{won ? "Save…" : "Save"}</button>
        </div>
      </div>
    )
  }

  // ---------- read-only view ----------
  return (
    <div className="areas area-view">
      {head}
      {!opportunity.areas.length ? (
        <div className="card"><p className="muted" style={{ margin: 0 }}>No application areas yet.{closed ? '' : ' Click “+ Add area” to add the first one.'}</p></div>
      ) : opportunity.areas.map((a, ai) => {
        const unit = masterName(meta, a.unitId)
        const value = a.lines.reduce((s, l) => s + lineValueL(a.qty, l.consumption, l.rate, l.packSize), 0)
        return (
          <div className="card area" key={a.id}>
            <div className="area-head">
              <span className="area-no">{ai + 1}</span>
              <strong>{masterName(meta, a.areaId)}</strong>
              <span className="muted">{fmtNum(a.qty)} {unit}</span>
              <span className="spacer" />
              <strong>₹{fmtNum(value)} L</strong>
            </div>
            {a.lines.length ? (
              <div className="table-wrap">
                <table className="lines">
                  <thead><tr><th>Product</th><th>Pack</th><th className="num">Consumption</th><th className="num">Quantity</th>
                    <th className="num">Price per unit (₹)</th><th className="num">Price per pack (₹)</th><th className="num">Value (₹ L)</th></tr></thead>
                  <tbody>
                    {a.lines.map((l) => {
                      const p = productById.get(String(l.productId))
                      const pu = p ? masterName(meta, p.unitId) : ''
                      const packs = linePacks(a.qty, l.consumption, l.packSize)
                      return (
                        <tr key={l.id}>
                          <td>{p ? productLabel(p) : '–'}{l.skuCheck ? <> <span className="badge warn" title="Switched to this SKU automatically from an older product: please check the pack">check SKU</span></> : null}</td>
                          <td className="muted nowrap">{p ? packLabel(l.packSize, pu, p.packType) : ''}</td>
                          <td className="num">{fmtNum(l.consumption)} {pu}/{unit}</td>
                          <td className="num">{l.packSize !== 1 ? <>{fmtNum(packs, 0)} {p?.packType || 'packs'}<div className="hint">{fmtNum(lineQty(a.qty, l.consumption, l.packSize))} {pu}</div></> : `${fmtNum(lineQty(a.qty, l.consumption))} ${pu}`}</td>
                          <td className="num">{fmtNum(l.rate)}</td>
                          <td className="num">{fmtNum(l.rate * l.packSize)}</td>
                          <td className="num"><strong>{fmtNum(lineValueL(a.qty, l.consumption, l.rate, l.packSize))}</strong></td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : <p className="muted" style={{ margin: 0 }}>No products on this area.</p>}
          </div>
        )
      })}
      {opportunity.areas.length ? (
        <div className="areas-foot"><span className="spacer" />
          {won && opportunity.wonValueL != null
            ? <span>Won value: <strong>₹{fmtNum(opportunity.wonValueL)} L</strong> · current ₹{fmtNum(opportunity.valueL)} L</span>
            : <span>Opportunity value: <strong>₹{fmtNum(opportunity.valueL)} L</strong></span>}
        </div>
      ) : null}
      {splitting ? <SplitDialog opportunity={opportunity} onClose={() => setSplitting(false)} onDone={() => { setSplitting(false); onSaved() }} /> : null}
      {closed ? <p className="hint">This opportunity is {opportunity.stage}, so its application areas can’t be changed.</p> : null}
    </div>
  )
}
