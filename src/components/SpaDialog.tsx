// SPA (Special Price Approval) for one opportunity: the revisions made so far (download any of them) and the form
// for a new revision. The product lines come from the opportunity's application areas (packs and price per pack).
import { useEffect, useState } from 'react'
import type { CompanyOption } from './Companies.tsx'
import { ErrorBox, Field, Loading, Modal, SearchSelect, downloadFile, fmtDate, fmtNum, useFeedback } from './ui.tsx'
import { createSpaFn, listCompanyOptionsFn, listSpasFn, spaDraftFn } from '../lib/api.ts'
import { masterOptions, useMeta } from '../lib/session.ts'
import type { SpaInput } from '../server/services.ts'

type Draft = Awaited<ReturnType<typeof spaDraftFn>>
type Revision = Awaited<ReturnType<typeof listSpasFn>>[number]

const download = (id: number) => { downloadFile(`/api/export/spa-${id}.xlsx`, `SPA-${id}.xlsx`).catch(() => { window.location.href = `/api/export/spa-${id}.xlsx` }) }
/** Can this device share files (phones: WhatsApp, email…)? */
const canShareFiles = () => typeof navigator !== 'undefined' && typeof navigator.canShare === 'function'
  && navigator.canShare({ files: [new File([''], 'x.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] })
/** Opens the phone's share sheet with the SPA's Excel file attached (falls back to downloading it). */
async function share(id: number) {
  const res = await fetch(`/api/export/spa-${id}.xlsx`, { credentials: 'same-origin' })
  if (!res.ok) throw new Error(res.status === 401 ? 'Please sign in again' : 'The SPA could not be loaded')
  const cd = res.headers.get('Content-Disposition') ?? ''
  const name = decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(cd)?.[1] ?? '') || `SPA-${id}.xlsx`
  const file = new File([await res.blob()], name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  if (canShareFiles()) {
    try { await navigator.share({ files: [file], title: name.replace(/\.xlsx$/, '') }) } catch (e) { if ((e as Error).name !== 'AbortError') throw e }
  } else download(id)
}

/** YYYY-MM-DD plus n months (the 31st becomes the month's last day), as on the server. */
const plusMonths = (day: string, n: number) => {
  const [y, mo, d] = day.split('-').map(Number)
  if (!y || !mo || !d) return ''
  const last = new Date(Date.UTC(y, mo - 1 + n + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, mo - 1 + n, Math.min(d, last))).toISOString().slice(0, 10)
}

export function SpaDialog({ opportunityId, onClose }: { opportunityId: number; onClose: () => void }) {
  const meta = useMeta()
  const { toast } = useFeedback()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [revisions, setRevisions] = useState<Revision[]>([])
  const [companies, setCompanies] = useState<CompanyOption[]>([])
  const [input, setInput] = useState<SpaInput | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [making, setMaking] = useState(false)

  const reload = async () => {
    const [d, r, c] = await Promise.all([spaDraftFn({ data: { id: opportunityId } }), listSpasFn({ data: { id: opportunityId } }), listCompanyOptionsFn()])
    setDraft(d); setInput(d.input); setRevisions(r); setCompanies(c)
    if (!r.length) setMaking(true)
  }
  useEffect(() => { reload().catch((e) => setError((e as Error).message)) }, [opportunityId])

  const set = <K extends keyof SpaInput>(k: K, v: SpaInput[K]) => setInput((i) => (i ? { ...i, [k]: v } : i))
  const customers = companies.filter((c) => (c.kind === 'account' || c.kind === 'partner') && (c.active || c.id === input?.customerId))
    .map((c) => ({ value: String(c.id), label: c.name, group: c.kind === 'account' ? 'Accounts' : 'Channel partners' }))
  const total = draft?.lines.reduce((s, l) => s + l.billing, 0) ?? 0

  const [shareable, setShareable] = useState(false)
  useEffect(() => { setShareable(canShareFiles()) }, [])
  const save = async () => {
    if (!input) return
    setError(null); setBusy(true)
    try {
      const row = await createSpaFn({ data: { id: opportunityId, input } })
      if (shareable) {
        toast(`SPA-${row.revision} saved`)
        await share(row.id).catch((e) => toast((e as Error).message, 'error')) // phones: straight to the share sheet (WhatsApp, email…)
      } else {
        toast(`SPA-${row.revision} saved and downloaded`)
        download(row.id)
      }
      onClose() // back to the opportunity
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <Modal title="Special Price Approval (SPA)" onClose={onClose}>
      {!draft || !input ? (error ? <ErrorBox error={error} /> : <Loading />) : (
        <div className="spa">
          {revisions.length ? (
            <div className="section">
              <h3>Revisions</h3>
              <table className="lines"><thead><tr><th>SPA</th><th>Made</th><th>By</th><th className="num">Total (₹ L)</th><th /></tr></thead>
                <tbody>{revisions.map((r) => (
                  <tr key={r.id}><td><strong>SPA-{r.revision}</strong></td><td>{fmtDate(r.createdAt)}</td><td>{r.createdByName ?? '–'}</td>
                    <td className="num">{fmtNum(r.totalL)}</td><td><span style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                      <button type="button" className="link" onClick={() => { download(r.id); onClose() }}>Download Excel</button>
                      {shareable ? <button type="button" className="link" onClick={() => share(r.id).catch((e) => toast((e as Error).message, 'error'))}>Share…</button> : null}
                    </span></td></tr>
                ))}</tbody></table>
              {!making ? <div className="form-actions"><button type="button" className="primary" onClick={() => setMaking(true)}>+ New revision</button></div> : null}
            </div>
          ) : null}

          {making ? <>
            <h3>{revisions.length ? `New revision (SPA-${revisions[0].revision + 1})` : 'New SPA (SPA-1)'}</h3>
            <div className="form-grid">
              <Field name="spaSegment" label="Customer segment" type="select" required noBlank
                options={masterOptions(meta, 'customerSegment', input.customerSegmentId)} value={input.customerSegmentId ?? ''}
                onChange={(v) => set('customerSegmentId', v ? Number(v) : null)} />
              <div className="field">
                <label>Customer (billed to) *</label>
                <SearchSelect ariaLabel="Customer" value={input.customerId ? String(input.customerId) : ''} options={customers}
                  onChange={(v) => {
                    const c = companies.find((x) => x.id === Number(v))
                    // The customer's SAP code and payment terms are filled in (both can still be changed)
                    setInput((i) => (i ? { ...i, customerId: v ? Number(v) : null, customerCode: c?.sapCustomerCode || i.customerCode,
                      paymentTermId: c?.paymentTermId ?? i.paymentTermId } : i))
                  }} />
              </div>
              <Field name="spaCode" label="Customer code" value={input.customerCode} onChange={(v) => set('customerCode', v)} hint="From the company's SAP customer code, if set" />
              <Field name="spaPayment" label="Payment terms" type="select" required options={masterOptions(meta, 'paymentTerm', input.paymentTermId)}
                value={input.paymentTermId ?? ''} onChange={(v) => set('paymentTermId', v ? Number(v) : null)} hint="From the customer, if set" />
              <Field name="spaFrom" label="Valid from" type="date" required value={input.validFrom}
                onChange={(v) => setInput((i) => (i ? { ...i, validFrom: v, validTill: plusMonths(v, 3) } : i))} />
              <Field name="spaTill" label="Valid till" type="date" value={input.validTill} onChange={(v) => set('validTill', v)} hint="3 months from “valid from”; can be changed" />
              <Field name="spaTax" label="Tax / freight" type="select" required noBlank options={masterOptions(meta, 'taxTerm', input.taxTermId)}
                value={input.taxTermId ?? ''} onChange={(v) => set('taxTermId', v ? Number(v) : null)} />
              <Field name="spaOrc" label="ORC (if any) % with details" value={input.orc} onChange={(v) => set('orc', v)} />
              <Field name="spaOther" label="Other products expected" value={input.otherProducts} onChange={(v) => set('otherProducts', v)} wide />
              <Field name="spaRemarks" label="Any other conditions / remarks" type="textarea" value={input.remarks} onChange={(v) => set('remarks', v)} wide />
            </div>

            <h3 style={{ marginTop: 14 }}>Products (from the application areas)</h3>
            {draft.lines.length ? (
              <div className="table-wrap"><table className="lines">
                <thead><tr><th>Product</th><th>SAP code</th><th className="num">Pack</th><th className="num">Price per pack (₹)</th><th className="num">Quantity (packs)</th><th className="num">Billing value (₹)</th><th className="num">Rate per unit (₹)</th></tr></thead>
                <tbody>{draft.lines.map((l, i) => (
                  <tr key={i}><td>{l.product}</td><td className="muted">{l.sapCode}</td><td className="num">{fmtNum(l.packSize)} {l.packUnit}</td>
                    <td className="num">{fmtNum(l.pricePerPack)}</td><td className="num">{fmtNum(l.packs, 0)}</td><td className="num">{fmtNum(l.billing)}</td><td className="num">{fmtNum(l.ratePerUnit)}</td></tr>
                ))}</tbody>
                <tfoot><tr><td colSpan={5}>Total business scope: ₹{fmtNum(total / 1e5)} L</td><td className="num">{fmtNum(total)}</td><td /></tr></tfoot>
              </table></div>
            ) : <p className="muted">No products yet: add them to the application areas first.</p>}
            <p className="hint">Ex-factory and discount are left empty; prices come from the price per unit on each product line.</p>

            <h3 style={{ marginTop: 14 }}>Competition products (optional)</h3>
            {input.competitors.map((c, i) => (
              <div className="spa-comp" key={i}>
                <SearchSelect ariaLabel="Competitor" placeholder="— competitor —" value={c.competitorId ? String(c.competitorId) : ''}
                  options={masterOptions(meta, 'competitor', c.competitorId).map(([v, label]) => ({ value: String(v), label }))}
                  onChange={(v) => set('competitors', input.competitors.map((x, j) => (j === i ? { ...x, competitorId: v ? Number(v) : null } : x)))} />
                {(['product', 'packSize', 'price', 'qty'] as const).map((k) => (
                  <input key={k} aria-label={k} placeholder={{ product: 'Product', packSize: 'Pack size', price: 'Price per pack', qty: 'Quantity' }[k]}
                    type={k === 'product' ? 'text' : 'number'} min={0} step="any" value={c[k] ?? ''}
                    onChange={(e) => set('competitors', input.competitors.map((x, j) => (j === i ? { ...x, [k]: k === 'product' ? e.target.value : e.target.value === '' ? null : Number(e.target.value) } : x)))} />
                ))}
                <button type="button" className="link" aria-label="Remove competitor line" onClick={() => set('competitors', input.competitors.filter((_, j) => j !== i))}>✕</button>
              </div>
            ))}
            <button type="button" className="link" onClick={() => set('competitors', [...input.competitors, { competitorId: null, product: '', packSize: null, price: null, qty: null }])}>+ Add competitor line</button>

            <ErrorBox error={error} />
            <div className="form-actions">
              {revisions.length ? <button type="button" onClick={() => setMaking(false)}>Cancel</button> : null}
              <button type="button" className="primary" onClick={save} disabled={busy || !draft.lines.length}>{shareable ? 'Save and share SPA' : 'Save and download SPA'}</button>
            </div>
          </> : null}
        </div>
      )}
    </Modal>
  )
}
