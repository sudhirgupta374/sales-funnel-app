import { useState } from 'react'
import { CompanySelect, SimilarWarning, isApplicatorPartner, isDistributorPartner, useSimilar, type CompanyOption } from './Companies.tsx'
import { ErrorBox, Field, Modal, MonthPicker, fmtNum, thisMonth, useFeedback, useSubmit } from './ui.tsx'
import { addCompetitorFn, createOpportunityFn, similarCompetitorsFn, updateOpportunityFn, winOpportunityFn } from '../lib/api.ts'
import { areasValueL, balanceOf } from '../lib/award.ts'
import { AreasGrid, fromDetail, toPayload, type Area } from './AreasEditor.tsx'
import { addMonths } from '../lib/oih.ts'
import { POSITIONS, STAGE_LABEL, reasonFits, type Stage } from '../lib/masters.ts'
import { masterById, masterName, masterOptions, mastersOf, useMeta } from '../lib/session.ts'
import type { BalanceChoice, OpportunityDetail } from '../server/services.ts'

/**
 * A new opportunity (under a project), or the details of an existing one.
 * The sales status of an existing opportunity is changed with <StatusForm> instead.
 */
export function OpportunityForm({ projectId, opportunity: o, companies: initialCompanies, onSaved, onCancel }: {
  projectId: number; opportunity?: OpportunityDetail; companies: CompanyOption[]
  onSaved: (id: number) => void; onCancel?: () => void
}) {
  const meta = useMeta()
  const { toast } = useFeedback()
  const isNew = !o
  const [companies, setCompanies] = useState(initialCompanies)
  const added = (c: CompanyOption) => setCompanies((list) => [...list, c])
  const [competitors, setCompetitors] = useState<number[]>(o?.competitorIds ?? [])
  const [noCompetitor, setNoCompetitor] = useState(!!o?.noCompetitor)
  const pickCompetitor = (id: number, on: boolean) => { setNoCompetitor(false); setCompetitors((list) => (on ? [...list, id] : list.filter((x) => x !== id))) }
  const [applicatorId, setApplicatorId] = useState(o?.applicatorId ?? null)
  const [distributorId, setDistributorId] = useState(o?.distributorId ?? null)
  const defaultStatus = String(mastersOf(meta, 'salesStatus').find((s) => s.locked && s.tag === 'open')?.id ?? '')
  const [addedComps, setAddedComps] = useState<{ id: number; name: string; active: boolean }[]>([])
  const [addingComp, setAddingComp] = useState(false)
  const competitorList = [...mastersOf(meta, 'competitor'), ...addedComps.filter((a) => !mastersOf(meta, 'competitor').some((c) => c.id === a.id))]
    .filter((c) => c.active || competitors.includes(c.id))

  const { busy, error, onSubmit } = useSubmit(async (data) => {
    if (!noCompetitor && !competitors.length) throw new Error('Mark at least one competitor (or tick “No competitor”)')
    const saved = isNew
      ? await createOpportunityFn({ data: { parentId: projectId, input: data } })
      : await updateOpportunityFn({ data: { id: o!.id, input: data } })
    toast(isNew ? 'Opportunity added' : 'Saved')
    onSaved(saved.id)
  })

  return (
    <form onSubmit={onSubmit}>
      <div className="form-grid">
        <Field name="name" label="Opportunity name" required defaultValue={o?.name} placeholder="e.g. Basement waterproofing" />
        {isNew ? <>
          <Field name="salesStatusId" label="Sales status" type="select" noBlank required defaultValue={defaultStatus}
            options={masterOptions(meta, 'salesStatus', null, (s) => s.tag === 'open')} />
          <Field name="expectedConv" label="Expected conversion month" type="month" required defaultValue={addMonths(thisMonth(), 2)} />
        </> : null}
        <Field name="specHandled" label="Handled by specifications" type="select" noBlank required options={YES_NO} defaultValue={o?.specHandled ? 'yes' : 'no'} />
        <Field name="specStatusId" label="Specification status" type="select" options={masterOptions(meta, 'specStatus', o?.specStatusId)} defaultValue={o?.specStatusId} />
        <CompanySelect kind="partner" name="applicatorId" label="PA / Applicator" value={applicatorId} onChange={setApplicatorId} options={companies} onAdded={added}
          filter={isApplicatorPartner} preset={{ isApplicator: true }} />
        <CompanySelect kind="partner" name="distributorId" label="PBA / Distributor" value={distributorId} onChange={setDistributorId} options={companies} onAdded={added}
          filter={isDistributorPartner} preset={{ isDistributor: true }} />
        <div className="field wide">
          <label>Make list / major competitors *</label>
          <input type="hidden" name="competitorIds" value={competitors.join(',')} />
          <input type="hidden" name="noCompetitor" value={noCompetitor ? 'yes' : ''} />
          <div className="chips">
            <label className={`chip none-chip ${noCompetitor ? 'on' : ''}`}>
              <input type="checkbox" checked={noCompetitor} onChange={(e) => { setNoCompetitor(e.target.checked); if (e.target.checked) setCompetitors([]) }} />
              No competitor
            </label>
            {competitorList.map((c) => (
              <label key={c.id} className={`chip ${competitors.includes(c.id) ? 'on' : ''}`}>
                <input type="checkbox" checked={competitors.includes(c.id)} onChange={(e) => pickCompetitor(c.id, e.target.checked)} />
                {c.name}
              </label>
            ))}
          </div>
          <div className="hint">Mark at least one competitor, or “No competitor”.</div>
          <button type="button" className="link" style={{ marginTop: 6 }} onClick={() => setAddingComp(true)}>+ New competitor</button>
          {addingComp ? <CompetitorDialog onClose={() => setAddingComp(false)}
            onCreated={(c) => { setAddedComps((l) => [...l, c]); pickCompetitor(c.id, true) }} /> : null}
        </div>
        <Field name="remarks" label="Remarks" type="textarea" wide defaultValue={o?.remarks} />
      </div>
      <ErrorBox error={error} />
      <div className="form-actions">
        {onCancel ? <button type="button" onClick={onCancel}>Cancel</button> : null}
        <button className="primary" type="submit" disabled={busy}>{isNew ? 'Add opportunity' : 'Save changes'}</button>
      </div>
    </form>
  )
}

const YES_NO: [string, string][] = [['yes', 'Yes'], ['no', 'No']]
const yn = (v: boolean | null | undefined) => (v == null ? '' : v ? 'yes' : 'no')
const nextMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }

/**
 * Change the sales status (and conversion month, or the won / lost / dropped details) of an opportunity.
 * Winning it also asks for the awarded quantities; if less was awarded than quoted, the rest is kept open,
 * marked lost (Partial award) or discarded.
 */
export function StatusForm({ opportunity: o, onSaved, onCancel }: { opportunity: OpportunityDetail; onSaved: () => void; onCancel: () => void }) {
  const meta = useMeta()
  const { toast } = useFeedback()
  const [status, setStatus] = useState(String(o.salesStatusId))
  const [tripartite, setTripartite] = useState(yn(o.tripartite))
  const [techService, setTechService] = useState(yn(o.techService))
  // Reasons: the main reason can't be picked again as the second or third, nor the second as the third
  const str = (v: number | null | undefined) => (v ? String(v) : '')
  const [winR, setWinR] = useState(str(o.winReasonId))
  const [lostR, setLostR] = useState(str(o.lostReasonId))
  const [r2, setR2] = useState(str(o.reason2Id))
  const [r3, setR3] = useState(str(o.reason3Id))
  const pickMain = (set: (v: string) => void) => (v: string) => { set(v); if (r2 === v) setR2(''); if (r3 === v) setR3('') }
  const pickR2 = (v: string) => { setR2(v); if (r3 === v) setR3('') }
  // Positions: the competitor's starts at L2 when we are L1, at L1 when we are L2 or lower (changeable)
  const [ourPos, setOurPos] = useState(o.ourPosition || '')
  const [compPos, setCompPos] = useState(o.competitorPosition || '')
  const pickOurPos = (v: string) => { setOurPos(v); setCompPos(v === 'L1' ? 'L2' : /^L\d$/.test(v) ? 'L1' : v ? 'Not known' : '') }
  const marked = o.competitorIds.map((id) => ({ id, name: masterName(meta, id) })).filter((c) => c.name)
  const [against, setAgainst] = useState(o.againstUnknown ? 'unknown' : o.againstCompetitorId && o.competitorIds.includes(o.againstCompetitorId) ? String(o.againstCompetitorId) : marked.length === 1 ? String(marked[0].id) : '')
  const [awarded, setAwarded] = useState<Area[]>(() => fromDetail(o))
  const [rest, setRest] = useState<BalanceChoice | ''>('')
  const [restConv, setRestConv] = useState(nextMonth())
  const stage = (masterById(meta, Number(status))?.tag || 'open') as Stage
  const wasClosed = o.stage !== 'open'
  const winning = stage === 'won' && o.stage !== 'won'

  // Live preview of the balance, using the same rule as the server.
  const rateOf = (productId: number) => meta.products.find((p) => p.id === productId)?.rate ?? 0
  const awardedPlain = toPayload(awarded).map((a) => ({
    ...a, qty: Number.isFinite(a.qty) ? a.qty : 0,
    lines: a.lines.map((l) => ({ ...l, consumption: Number.isFinite(l.consumption) ? l.consumption : 0, rate: l.rate ?? rateOf(l.productId) })),
  }))
  const balance = winning ? balanceOf(o.areas, awardedPlain) : []
  const balanceValue = areasValueL(balance)

  const { busy, error, onSubmit } = useSubmit(async (data) => {
    if (winning) {
      if (balance.length && !rest) throw new Error('Less was awarded than quoted: choose what happens to the rest')
      await winOpportunityFn({ data: { id: o.id, input: data, areas: toPayload(awarded), balance: balance.length ? (rest || null) : null, balanceConv: rest === 'open' ? restConv : null } })
    } else {
      await updateOpportunityFn({ data: { id: o.id, input: data } })
    }
    toast(stage === o.stage && status === String(o.salesStatusId) ? 'Saved' : `Status changed to ${masterById(meta, Number(status))?.name}`)
    onSaved()
  })

  const main = stage === 'won' ? winR : stage === 'lost' ? lostR : ''
  return (
    <form onSubmit={onSubmit} className={winning ? 'award' : ''}>
      <div className="form-grid">
        <Field name="salesStatusId" label="Sales status" type="select" noBlank required options={masterOptions(meta, 'salesStatus', o.salesStatusId)} value={status} onChange={setStatus} />
        {stage === 'open'
          ? <Field name="expectedConv" label="Expected conversion month" type="month" required defaultValue={o.expectedConv} />
          : stage !== 'dropped'
            ? <Field name="outcomeMonth" label={stage === 'won' ? 'Won month' : 'Lost month'} type="month" required max={thisMonth()}
              defaultValue={o.outcomeMonth && o.outcomeMonth <= thisMonth() ? o.outcomeMonth : thisMonth()} hint="This month or earlier" />
            : null}
        {stage === 'won' || stage === 'lost'
          ? <Field name="quotationValueL" label="Quotation value (₹ L)" type="number" required defaultValue={o.quotationValueL ?? undefined}
            hint="The value quoted to the client" />
          : null}
        {stage === 'won' ? <>
          <Field name="winReasonId" label="Main reason for the win" type="select" required
            options={masterOptions(meta, 'lostReason', o.winReasonId, (r) => reasonFits(r.tag, 'win'))} value={winR} onChange={pickMain(setWinR)} />
          <Field name="durationMonths" label="Duration (months)" type="number" required defaultValue={o.durationMonths} />
          <Field name="execStart" label="Execution start month" type="month" required defaultValue={o.execStart || addMonths(thisMonth(), 1)} />
          <Field name="tripartite" label="Tripartite warranty required?" type="select" required options={YES_NO} value={tripartite}
            onChange={(v) => { setTripartite(v); if (v === 'yes') setTechService('yes') }} />
          <Field name="techService" label="Technical service required?" type="select" required options={YES_NO}
            value={tripartite === 'yes' ? 'yes' : techService} onChange={setTechService} disabled={tripartite === 'yes'}
            hint={tripartite === 'yes' ? 'Always included with a tripartite warranty' : undefined} />
        </> : null}
        {stage === 'lost' ? <Field name="lostReasonId" label="Main reason for the loss" type="select" required options={masterOptions(meta, 'lostReason', o.lostReasonId, (r) => reasonFits(r.tag, 'loss'))} value={lostR} onChange={pickMain(setLostR)} /> : null}
        {stage === 'won' || stage === 'lost' ? <>
          <Field name="reason2Id" label={`Second reason for the ${stage === 'won' ? 'win' : 'loss'}`} type="select" placeholder="— none —"
            options={masterOptions(meta, 'lostReason', null, (r) => reasonFits(r.tag, stage === 'won' ? 'win' : 'loss') && String(r.id) !== main)} value={r2} onChange={pickR2} />
          <Field name="reason3Id" label={`Third reason for the ${stage === 'won' ? 'win' : 'loss'}`} type="select" placeholder="— none —"
            options={masterOptions(meta, 'lostReason', null, (r) => reasonFits(r.tag, stage === 'won' ? 'win' : 'loss') && String(r.id) !== main && String(r.id) !== r2)} value={r3} onChange={setR3} />
          <Field name="ourPosition" label="MYK position" type="select" required options={POSITIONS} value={ourPos} onChange={pickOurPos}
            hint="Our price rank among bidders (L1 = lowest)" />
          {o.noCompetitor ? (
            <div className="field"><label>{stage === 'won' ? 'Won against' : 'Lost against'}</label><div className="readonly-value">No competitor</div></div>
          ) : <>
            <div className="field wide">
              <label>Competitors on this opportunity</label>
              <div className="readonly-value">{marked.length ? marked.map((c) => c.name).join(', ') : 'None marked — add them with Edit details'}</div>
            </div>
            <Field name="against" label={`Competitor for the position (${stage === 'won' ? 'won' : 'lost'} against)`} type="select" required
              options={[...marked.map((c) => [String(c.id), c.name] as [string, string]), ['unknown', 'Not known'] as [string, string]]}
              value={against} onChange={setAgainst} />
            <Field name="competitorPosition" label="Competitor position" type="select" required options={POSITIONS} value={compPos} onChange={setCompPos}
              hint="L1 when we are L2 or lower; L2 when we are L1" />
          </>}
        </> : null}
        {stage !== 'open' ? <Field name="closeRemarks" label={stage === 'dropped' ? 'Why was it dropped?' : 'Remark'} type="textarea" wide required={stage === 'dropped'} defaultValue={o.closeRemarks} /> : null}
        {wasClosed ? <Field name="changeReason" label={`Why are you changing a ${STAGE_LABEL[o.stage].toLowerCase()} opportunity?`} type="textarea" wide required
          hint="Recorded in the activity log." /> : null}
      </div>

      {winning ? (
        <fieldset className="areas award-scope">
          <legend>Awarded scope</legend>
          <p className="hint" style={{ marginTop: 0 }}>
            Change the quantities, consumptions or rates if only part of the opportunity was awarded. If another applicator has part of the work, use Split… on the opportunity page (before or after winning). Quoted value: <strong>₹{fmtNum(o.valueL)} L</strong>.
          </p>
          <AreasGrid areas={awarded} onChange={setAwarded} totalLabel="Awarded value" />
          {balance.length ? (
            <div className="warn-box rest-box" role="group" aria-label="The rest of the opportunity">
              <strong>Less was awarded than quoted.</strong> The rest is worth <strong>₹{fmtNum(balanceValue)} L</strong>
              {' '}({balance.map((b) => `${masterName(meta, b.areaId)} ${fmtNum(b.qty)} ${masterName(meta, b.unitId)}`).join(', ')}). What happens to it?
              <label className="radio"><input type="radio" checked={rest === 'open'} onChange={() => setRest('open')} />
                Keep it open as a new opportunity, “{o.name} – balance”</label>
              {rest === 'open' ? (
                <div className="field rest-month">
                  <label htmlFor="rest-conv">Expected conversion month for the balance *</label>
                  <MonthPicker id="rest-conv" required value={restConv} onChange={setRestConv} />
                </div>
              ) : null}
              <label className="radio"><input type="radio" checked={rest === 'lost'} onChange={() => setRest('lost')} />
                Mark it lost (reason: Partial award) — it appears in Lost orders</label>
              <label className="radio"><input type="radio" checked={rest === 'discard'} onChange={() => setRest('discard')} />
                Discard it (only noted in the activity log)</label>
            </div>
          ) : null}
        </fieldset>
      ) : null}

      {stage !== 'open' && stage !== o.stage ? (
        <p className="hint">Saved as {STAGE_LABEL[stage].toLowerCase()}, the opportunity {stage === 'won' ? 'moves to the Won list; its value at award is recorded, and later scope changes need a reason' : stage === 'lost' ? 'moves to Lost orders and its application areas are locked' : 'moves to the Dropped list and its application areas are locked'}.</p>
      ) : null}
      <ErrorBox error={error} />
      <div className="form-actions">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button className="primary" type="submit" disabled={busy}>Save status</button>
      </div>
    </form>
  )
}

/** Add a competitor (anyone can; the ~90% duplicate check runs as you type). */
export function CompetitorDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (c: { id: number; name: string; active: boolean }) => void }) {
  const { toast } = useFeedback()
  const [name, setName] = useState('')
  const matches = useSimilar((n) => similarCompetitorsFn({ data: { name: n } }), name)
  const { busy, error, onSubmit } = useSubmit(async () => {
    const c = await addCompetitorFn({ data: { name, allowDuplicate: matches.length > 0 } })
    toast('Competitor added')
    onCreated({ id: c.id, name: c.name, active: c.active })
    onClose()
  })
  return (
    <Modal title="New competitor" onClose={onClose} small>
      <form onSubmit={onSubmit}>
        <div className="form-grid"><Field name="competitorName" label="Name" required wide value={name} onChange={setName} /></div>
        <SimilarWarning matches={matches} what="competitors" />
        <ErrorBox error={error} />
        <div className="form-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={busy}>{matches.length ? 'Add anyway' : 'Add'}</button>
        </div>
      </form>
    </Modal>
  )
}
