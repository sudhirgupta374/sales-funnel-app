import '@tanstack/react-start/server-only'
// Editable fields per entity, with light validation and type coercion.
import { BUSINESS_SEGMENTS, LISTS } from '../lib/lookups.ts'

type FieldDef =
  | { type: 'text'; max: number; required?: boolean }
  | { type: 'number' }
  | { type: 'enum'; options: readonly (string | number)[] }
  | { type: 'month' }
  | { type: 'bool' }
  | { type: 'ref' }

const t = (max = 200): FieldDef => ({ type: 'text', max })
const req = (max = 200): FieldDef => ({ type: 'text', max, required: true })
const n = (): FieldDef => ({ type: 'number' })
const e = (options: readonly (string | number)[]): FieldDef => ({ type: 'enum', options })
const month = (): FieldDef => ({ type: 'month' })

export const ENTITIES = {
  deals: {
    clientName: t(), projectName: req(), state: t(80), city: t(80), accountId: { type: 'ref' },
    projectType: e(LISTS.projectTypes), projectCostCr: n(), projectCategory: e(LISTS.projectCategories),
    businessSegment: e(Object.keys(BUSINESS_SEGMENTS)), subSegment: t(80),
    consultant: t(), pmc: t(), projectStatus: e(LISTS.projectStatuses), specStatus: e(LISTS.specStatuses),
    competitors: t(300), salesStatus: e(LISTS.salesStatuses), epcContractor: t(), applicator: t(), distributor: t(),
    productSegment: e(LISTS.productSegments), productName: t(), areaOfApplication: e(LISTS.areasOfApplication),
    qty: n(), unit: e(LISTS.units), materialValueL: n(), expectedConv: month(), probability: n(),
    remarks: t(4000), contactPerson: t(), contactNumber: t(40),
    outcomeMonth: month(), quotationValueL: n(), ourPosition: e(LISTS.positions), wonLostAgainst: t(),
    competitorPosition: e(LISTS.positions), reason1: e(LISTS.winLossReasons), reason2: e(LISTS.winLossReasons),
    reason3: e(LISTS.winLossReasons), outcomeRemarks: t(4000),
    mustWin: { type: 'bool' }, supportRequired: t(500),
  },
  orders: {
    productName: t(), materialQty: n(), materialUnit: e(LISTS.units), pricePerUnit: n(),
    billedQty: n(), cyProjQty: n(), next3ProjQty: n(), remarks: t(4000),
  },
  accounts: {
    name: req(), accountType: e(LISTS.accountTypes), coverage: e(LISTS.accountCoverage),
    state: t(80), city: t(80), hoLocation: t(), roLocation: t(), focusedSector: e(LISTS.focusedSectors),
    annualTurnoverCr: n(), contractsName: t(), contractsPhone: t(40), contractsEmail: t(),
    purchaseName: t(), purchasePhone: t(40), purchaseEmail: t(), designName: t(), designPhone: t(40),
    designEmail: t(), remarks: t(4000),
  },
  channelPartners: {
    name: req(), partnerType: e(LISTS.channelTypes), state: t(80), city: t(80),
    hoLocation: t(), majorSegment: e(LISTS.productSegments), annualTurnoverL: n(), annualPotentialL: n(),
    lySalesL: n(), cyPlanL: n(), ytdSalesL: n(), contact1Name: t(), contact1Phone: t(40),
    contact2Name: t(), contact2Phone: t(40), remarks: t(4000),
  },
} satisfies Record<string, Record<string, FieldDef>>

export type Entity = keyof typeof ENTITIES

export class ValidationError extends Error {
  status = 400
}

const label = (key: string) =>
  key.replace(/L$/, ' (lacs)').replace(/Cr$/, ' (crs)').replace(/([A-Z0-9])/g, ' $1').toLowerCase().replace(/^./, (c) => c.toUpperCase())

// Returns only known fields from `body`, coerced. With `partial`, missing fields are left out.
export function clean(entity: Entity, body: unknown, { partial = false } = {}): Record<string, unknown> {
  const defs = ENTITIES[entity] as Record<string, FieldDef>
  const src = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const [key, def] of Object.entries(defs)) {
    const required = def.type === 'text' && def.required
    if (!(key in src) || src[key] === undefined) {
      if (!partial && required) throw new ValidationError(`${label(key)} is required`)
      continue
    }
    let v: unknown = src[key]
    switch (def.type) {
      case 'text':
        v = v == null ? '' : String(v).trim()
        if ((v as string).length > def.max) throw new ValidationError(`${label(key)} is too long`)
        break
      case 'number':
        if (v === '' || v == null) { v = null; break }
        v = Number(v)
        if (!Number.isFinite(v)) throw new ValidationError(`${label(key)} must be a number`)
        if ((v as number) < 0) throw new ValidationError(`${label(key)} cannot be negative`)
        break
      case 'enum':
        v = v == null ? '' : String(v).trim()
        if (v && !def.options.map(String).includes(v as string)) throw new ValidationError(`${label(key)} has an invalid value`)
        break
      case 'month':
        v = v == null ? '' : String(v).trim()
        if (v && !/^\d{4}-(0[1-9]|1[0-2])$/.test(v as string)) throw new ValidationError(`${label(key)} must be a month (YYYY-MM)`)
        break
      case 'bool':
        v = v === true || v === 1 || v === '1' || v === 'true'
        break
      case 'ref':
        v = v === '' || v == null ? null : Number(v)
        if (v !== null && !Number.isInteger(v)) throw new ValidationError(`${label(key)} is invalid`)
        break
    }
    if (required && !v) throw new ValidationError(`${label(key)} is required`)
    out[key] = v
  }
  return out
}
