import { useId, useState } from 'react'
import { ErrorBox, Field, useFeedback, useSubmit } from './ui.tsx'
import { createDealFn, updateDealFn } from '../lib/api.ts'
import { ownerOptions, useIsManager, useMeta } from '../lib/session.ts'
import type { DealRow } from '../server/services.ts'

type Dir = { id: number; name: string; city?: string }

// The full deal form (FUNNEL + WIN-LOSS + MUST WIN columns). Used for both new and existing deals.
export function DealForm({ deal, accounts, partners, onSaved, onCancel }: {
  deal: Partial<DealRow>; accounts: Dir[]; partners: Dir[]; onSaved: (d: DealRow) => void; onCancel?: () => void
}) {
  const meta = useMeta()
  const manager = useIsManager()
  const { toast } = useFeedback()
  const L = meta.lists
  const isNew = !deal.id
  const uid = useId()
  const [segment, setSegment] = useState(deal.businessSegment ?? '')
  const [sub, setSub] = useState(deal.subSegment ?? '')
  const [productSegment, setProductSegment] = useState(deal.productSegment ?? '')
  const [status, setStatus] = useState(deal.salesStatus ?? 'IN-PROCESS')
  const [clientName, setClientName] = useState(deal.clientName ?? '')
  const [city, setCity] = useState(deal.city ?? '')

  const products = meta.products.filter((p) => p.active && (!productSegment || meta.familySegment[p.family] === productSegment))
  const closed = status === 'WON' || status === 'LOST'

  const { busy, error, onSubmit } = useSubmit(async (data) => {
    const saved = isNew ? await createDealFn({ data }) : await updateDealFn({ data: { id: deal.id!, input: data } })
    toast(isNew ? 'Deal created' : 'Saved')
    onSaved(saved)
  })

  const onAccount = (v: string) => {
    const acc = accounts.find((a) => String(a.id) === v)
    if (acc && !clientName) { setClientName(acc.name); if (!city) setCity(acc.city ?? '') }
  }

  return (
    <form onSubmit={onSubmit}>
      <datalist id={`products-${uid}`}>{products.map((p) => <option key={p.id} value={p.name}>{`${p.family} · ${p.category}`}</option>)}</datalist>
      <datalist id={`partners-${uid}`}>{partners.map((c) => <option key={c.id} value={c.name} />)}</datalist>

      <fieldset>
        <legend>Project</legend>
        <div className="form-grid">
          <Field name="projectName" label="Project name" required defaultValue={deal.projectName} />
          <Field name="accountId" label="Account" type="select" placeholder="— not linked —" defaultValue={deal.accountId}
            options={accounts.map((a) => [a.id, a.name] as [number, string])} onChange={onAccount}
            hint={accounts.length ? null : 'Add accounts on the Accounts page'} />
          <Field name="clientName" label="Client / account name" value={clientName} onChange={setClientName} />
          <Field name="city" label="City" value={city} onChange={setCity} />
          <Field name="state" label="State" defaultValue={deal.state} />
          <Field name="projectType" label="Project type" type="select" options={L.projectTypes} defaultValue={deal.projectType} />
          <Field name="projectCostCr" label="Project cost (crs)" type="number" defaultValue={deal.projectCostCr} />
          <Field name="projectCategory" label="Project category" type="select" options={L.projectCategories} defaultValue={deal.projectCategory} />
          <Field name="businessSegment" label="Business segment" type="select" options={Object.keys(meta.businessSegments)}
            value={segment} onChange={(v) => { setSegment(v); setSub('') }} />
          <Field name="subSegment" label="Business sub-segment" type="select" options={meta.businessSegments[segment] ?? []}
            value={sub} onChange={setSub} />
          <Field name="projectStatus" label="Project status" type="select" options={L.projectStatuses} defaultValue={deal.projectStatus} />
          <Field name="consultant" label="Consultant / architect" defaultValue={deal.consultant} />
          <Field name="pmc" label="PMC" defaultValue={deal.pmc} />
          <Field name="epcContractor" label="EPC / civil contractor" defaultValue={deal.epcContractor} />
        </div>
      </fieldset>

      <fieldset>
        <legend>Opportunity</legend>
        <div className="form-grid">
          <Field name="salesStatus" label="Sales status" type="select" noBlank options={L.salesStatuses} value={status} onChange={setStatus} />
          <Field name="specStatus" label="Specification status" type="select" options={L.specStatuses} defaultValue={deal.specStatus}
            hint="CLASS1 / CLASS2 / APPROVED count as specified" />
          <Field name="competitors" label="Make list / major competitors" defaultValue={deal.competitors} />
          <Field name="productSegment" label="Product segment" type="select" options={L.productSegments} value={productSegment} onChange={setProductSegment} />
          <Field name="productName" label="Product name" list={`products-${uid}`} defaultValue={deal.productName} hint="Pick from the catalogue or type" />
          <Field name="areaOfApplication" label="Area of application" type="select" options={L.areasOfApplication} defaultValue={deal.areaOfApplication} />
          <Field name="qty" label="Qty (area)" type="number" defaultValue={deal.qty} />
          <Field name="unit" label="Unit" type="select" options={L.units} defaultValue={deal.unit} />
          <Field name="materialValueL" label="Total material value (lacs)" type="number" defaultValue={deal.materialValueL} />
          <Field name="expectedConv" label="Expected conversion month" type="month" defaultValue={deal.expectedConv} />
          <Field name="probability" label="Winning probability" type="select" defaultValue={deal.probability}
            options={L.probabilities.map((p) => [p, `${Math.round(p * 100)}%`] as [number, string])} />
          <Field name="applicator" label="PA / applicator" list={`partners-${uid}`} defaultValue={deal.applicator} />
          <Field name="distributor" label="PBA / distributor" list={`partners-${uid}`} defaultValue={deal.distributor} />
          <Field name="contactPerson" label="Key contact person" defaultValue={deal.contactPerson} />
          <Field name="contactNumber" label="Contact number" type="tel" defaultValue={deal.contactNumber} />
          {manager ? (
            <Field name="ownerId" label="Salesperson" type="select" noBlank defaultValue={deal.ownerId ?? meta.user.id}
              options={ownerOptions(meta, deal.ownerId, deal.ownerName)} />
          ) : null}
          <Field name="remarks" label="Remarks / activity so far" type="textarea" wide defaultValue={deal.remarks} />
        </div>
      </fieldset>

      <fieldset>
        <legend>Must win</legend>
        <div className="form-grid">
          <Field name="mustWin" label={`Put on the cluster's must-win list (max ${meta.mustWinLimit})`} type="checkbox" wide defaultValue={deal.mustWin} />
          <Field name="supportRequired" label="Support required" placeholder="e.g. Pricing, technical demo" wide defaultValue={deal.supportRequired} />
        </div>
      </fieldset>

      <fieldset hidden={!closed}>
        <legend>Win / loss details</legend>
        <div className="form-grid">
          <Field name="outcomeMonth" label="Win / loss month" type="month" hint="Defaults to this month" defaultValue={deal.outcomeMonth} />
          <Field name="quotationValueL" label="Quotation value (lacs)" type="number" defaultValue={deal.quotationValueL} />
          <Field name="ourPosition" label="Our position" type="select" options={L.positions} defaultValue={deal.ourPosition} />
          <Field name="wonLostAgainst" label="Won / lost against" hint="Competitor name(s), comma separated" defaultValue={deal.wonLostAgainst} />
          <Field name="competitorPosition" label="Competitor position" type="select" options={L.positions} defaultValue={deal.competitorPosition} />
          <Field name="reason1" label="Main reason" type="select" options={L.winLossReasons} hint="Required when lost" defaultValue={deal.reason1} />
          <Field name="reason2" label="Second reason" type="select" options={L.winLossReasons} defaultValue={deal.reason2} />
          <Field name="reason3" label="Third reason" type="select" options={L.winLossReasons} defaultValue={deal.reason3} />
          <Field name="outcomeRemarks" label="Win / loss remarks" type="textarea" wide defaultValue={deal.outcomeRemarks} />
        </div>
      </fieldset>

      <ErrorBox error={error} />
      <div className="form-actions">
        {onCancel ? <button type="button" onClick={onCancel}>Cancel</button> : null}
        <button className="primary" type="submit" disabled={busy}>{isNew ? 'Create deal' : 'Save changes'}</button>
      </div>
    </form>
  )
}
