// Application areas with their product lines for one opportunity (area typed once, products nested).
// Product qty = area qty × consumption; value (₹ L) = product qty × rate ÷ 1,00,000.
// Saved areas show read-only; "Edit" unlocks them so nobody changes them by accident. All areas are saved together.
// <AreasGrid> (the editable grid) is also used for the awarded quantities when an opportunity is won.
import { useMemo, useState } from 'react'
import { isApplicatorPartner, useCompanyOptions } from './Companies.tsx'
import { ErrorBox, SearchSelect, fmtNum, useFeedback, type SelectOption } from './ui.tsx'
import { saveAreasFn } from '../lib/api.ts'
import { linePacks, lineQty, lineValueL } from '../lib/masters.ts'
import { masterById, masterName, masterOptions, mastersOf, packLabel, useMeta, useProductLabel } from '../lib/session.ts'
import type { OpportunityDetail } from '../server/services.ts'

export type Line = { key: number; productId: string; consumption: string; rate: string; packSize: number; srcLineId?: number }
export type Area = {
  key: number; areaId: string; qty: string; unitId: string; applicatorId: string; lines: Line[]; srcAreaId?: number
  /** set on a row made with "Split": the row it was split from (so the split can be undone) */
  splitOf?: number
}

let nextKey = 1
const blankLine = (): Line => ({ key: nextKey++, productId: '', consumption: '', rate: '', packSize: 1 })
export const num = (s: string) => (s.trim() === '' ? NaN : Number(s))

/** Editable rows from saved areas; each row remembers which saved area / line it came from. */
export function fromDetail(o: OpportunityDetail): Area[] {
  return o.areas.map((a) => ({
    key: nextKey++, areaId: String(a.areaId), qty: String(a.qty), unitId: String(a.unitId), applicatorId: a.applicatorId ? String(a.applicatorId) : '', srcAreaId: a.id,
    lines: a.lines.map((l) => ({ key: nextKey++, productId: String(l.productId), consumption: String(l.consumption), rate: String(l.rate), packSize: l.packSize, srcLineId: l.id })),
  }))
}

/** What the server expects (blank rate = the product's master rate). */
export function toPayload(areas: Area[]) {
  return areas.map((a) => ({
    areaId: Number(a.areaId), qty: num(a.qty), unitId: Number(a.unitId), applicatorId: a.applicatorId ? Number(a.applicatorId) : null, srcAreaId: a.srcAreaId ?? null,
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
export function AreasGrid({ areas, onChange, totalLabel = 'Opportunity value', defaultApplicator }: {
  areas: Area[]; onChange: (fn: (list: Area[]) => Area[]) => void; totalLabel?: string
  /** the opportunity's applicator, used by areas that don't name their own */
  defaultApplicator?: string
}) {
  const meta = useMeta()
  const applicators = useCompanyOptions('partner', areas.map((a) => Number(a.applicatorId) || null), isApplicatorPartner)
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
  const addArea = () => onChange((list) => [...list, { key: nextKey++, areaId: '', qty: '', unitId: fallbackUnit, applicatorId: '', lines: [blankLine()] }])
  const removeArea = (key: number) => onChange((list) => list.filter((a) => a.key !== key))
  const addLine = (areaKey: number) => onChange((list) => list.map((a) => (a.key === areaKey ? { ...a, lines: [...a.lines, blankLine()] } : a)))
  const removeLine = (areaKey: number, lineKey: number) =>
    onChange((list) => list.map((a) => (a.key === areaKey ? { ...a, lines: a.lines.filter((l) => l.key !== lineKey) } : a)))
  const areaValue = (a: Area) => a.lines.reduce((s, l) => s + lineValue(a, l), 0)

  // Split: give part of an area to another applicator. The new row copies the products, consumptions and rates;
  // the original row keeps the rest, so the total quantity is unchanged. "Undo split" adds it back.
  const [split, setSplit] = useState<{ key: number; applicatorId: string; qty: string; error?: string } | null>(null)
  const round = (v: number) => Number(v.toFixed(6))
  const doSplit = () => {
    if (!split) return
    const src = areas.find((a) => a.key === split.key)
    const total = src ? num(src.qty) : NaN
    const part = num(split.qty)
    if (!(part > 0) || !(part < total)) return setSplit({ ...split, error: `Give a quantity between 0 and ${fmtNum(total)}` })
    if (!split.applicatorId) return setSplit({ ...split, error: 'Choose the applicator for this part' })
    onChange((list) => list.flatMap((a) => a.key !== split.key ? [a] : [
      { ...a, qty: String(round(total - part)) },
      { key: nextKey++, areaId: a.areaId, qty: String(part), unitId: a.unitId, applicatorId: split.applicatorId, splitOf: a.key,
        lines: a.lines.map((l) => ({ key: nextKey++, productId: l.productId, consumption: l.consumption, rate: l.rate, packSize: l.packSize })) },
    ]))
    setSplit(null)
  }
  const undoSplit = (row: Area) => onChange((list) => list
    .filter((a) => a.key !== row.key)
    .map((a) => (a.key === row.splitOf ? { ...a, qty: String(round((num(a.qty) || 0) + (num(row.qty) || 0))) } : a)))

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
              <SearchSelect className="pa" ariaLabel="Applicator" value={a.applicatorId} options={applicators} onChange={(v) => setArea(a.key, { applicatorId: v })}
                placeholder={defaultApplicator ? `PA: ${defaultApplicator} (default)` : 'PA: — applicator —'} />
              <span className="spacer" />
              <strong>₹{fmtNum(areaValue(a))} L</strong>
              {a.splitOf && areas.some((x) => x.key === a.splitOf)
                ? <button type="button" className="link" onClick={() => undoSplit(a)} title="Give this quantity back to the area it was split from">Undo split</button>
                : <button type="button" className="link" disabled={!a.areaId || !(num(a.qty) > 0)} onClick={() => setSplit({ key: a.key, applicatorId: '', qty: '' })}
                    title="Give part of this area to another applicator">Split</button>}
              <button type="button" className="link danger-text" onClick={() => removeArea(a.key)}>Remove area</button>
            </div>
            {split?.key === a.key ? (
              <div className="split-box">
                <strong>Give part of this area to another applicator</strong>
                <div className="split-row">
                  <div className="field">
                    <label>Applicator</label>
                    <SearchSelect ariaLabel="Split applicator" placeholder="— applicator —" value={split.applicatorId} options={applicators}
                      onChange={(v) => setSplit({ ...split, applicatorId: v, error: undefined })} />
                  </div>
                  <div className="field">
                    <label htmlFor={`split-qty-${a.key}`}>Quantity ({areaUnit}, of {fmtNum(num(a.qty))})</label>
                    <input id={`split-qty-${a.key}`} type="number" min={0} step="any" value={split.qty} autoFocus
                      onChange={(e) => setSplit({ ...split, qty: e.target.value, error: undefined })}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); doSplit() } }} />
                  </div>
                  <button type="button" onClick={() => setSplit(null)}>Cancel</button>
                  <button type="button" className="primary" onClick={doSplit}>Split</button>
                </div>
                {split.error ? <div className="bad-text" role="alert">{split.error}</div> : null}
              </div>
            ) : null}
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
  const paName = (id: number | null) => (id ? opportunity.applicatorSplit.find((x) => x.id === id)?.name : opportunity.applicatorName) || ''

  const change = (fn: (list: Area[]) => Area[]) => { setAreas(fn); setDirty(true) }
  const startEdit = (withNewArea = false) => {
    const rows = fromDetail(opportunity)
    const unit = String(mastersOf(meta, 'unit').find((u) => u.active && u.tag !== 'product')?.id ?? '')
    setAreas(withNewArea ? [...rows, { key: nextKey++, areaId: '', qty: '', unitId: unit, applicatorId: '', lines: [blankLine()] }] : rows)
    setDirty(withNewArea)
    setReason('')
    setError(null)
    setEditing(true)
  }
  const cancel = async () => {
    if (dirty && !(await confirm('Discard your changes to the application areas?', 'Discard'))) return
    setAreas(fromDetail(opportunity)); setDirty(false); setError(null); setEditing(false)
  }
  const save = async () => {
    setError(null)
    setBusy(true)
    try {
      if (won && !reason.trim()) throw new Error('Give a reason for changing the scope of a won opportunity')
      await saveAreasFn({ data: { id: opportunity.id, areas: toPayload(areas), changeReason: won ? reason : undefined } })
      setDirty(false)
      setEditing(false)
      toast('Application areas saved')
      onSaved()
    } catch (e) {
      setError((e as Error).message)
    } finally { setBusy(false) }
  }

  const head = (
    <div className="section-head">
      <h2>Application areas & products</h2>
      {closed || editing ? null : (
        <div className="actions" style={{ display: 'flex', gap: 8 }}>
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
        <AreasGrid areas={areas} onChange={change} defaultApplicator={opportunity.applicatorName || undefined} />
        {won ? (
          <div className="field reason-field">
            <label htmlFor="scope-reason">Why is the scope changing? *</label>
            <textarea id="scope-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Client added the podium; consumption revised after trials" />
            <div className="hint">This opportunity is won. The change and the reason go into the activity log; the value at award ({`₹${fmtNum(opportunity.wonValueL ?? 0)} L`}) stays as it was.</div>
          </div>
        ) : null}
        <ErrorBox error={error} />
        <div className="form-actions sticky-actions">
          {dirty ? <span className="muted">Unsaved changes</span> : null}
          <button type="button" onClick={cancel} disabled={busy}>Cancel</button>
          <button type="button" className="primary" onClick={save} disabled={!dirty || busy}>Save</button>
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
              {paName(a.applicatorId) ? <span className="muted">· PA: {paName(a.applicatorId)}{a.applicatorId ? '' : ' (default)'}</span> : null}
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
      {closed ? <p className="hint">This opportunity is {opportunity.stage}, so its application areas can’t be changed.</p> : null}
    </div>
  )
}
