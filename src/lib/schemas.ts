// Validation schemas shared by the browser and the server.
// - Search-param schemas never throw: a bad value in the URL (e.g. ?owner=abc) is dropped, not shown as an error page.
// - Server-function schemas run on the server for every call, so the handlers only ever see well-formed input.
//   Field-level rules (required fields, lengths, numbers) live in src/server/fields.ts (clean()).
import { z } from 'zod'
import { COMPANY_KIND_KEYS, MASTER_KIND_KEYS, MONTH } from './masters.ts'

// ---------- building blocks ----------
const id = z.coerce.number().int().positive()
const optText = z.string().trim().min(1).max(200).optional().catch(undefined)
const optId = id.optional().catch(undefined)
const optMonth = z.string().regex(MONTH).optional().catch(undefined)
/** Free-form form input; each service validates the individual fields. */
const formInput = z.record(z.string(), z.unknown()).catch({})

// ---------- search params ----------
export const PROJECT_STAGE_FILTERS = ['open', 'won', 'lost', 'dropped', 'none'] as const
export const projectsSearch = z.object({
  q: optText,
  stage: z.enum(PROJECT_STAGE_FILTERS).optional().catch(undefined),
  owner: optId,
  account: optId,
  segment: optId,
  productSegment: optId,
  category: optId,
  convFrom: optMonth,
  convTo: optMonth,
  /** dropped projects instead of the active ones */
  dropped: z.literal(1).optional().catch(undefined),
  /** column sort / filters of the table (JSON, see DataTable) */
  t: z.string().max(4000).optional().catch(undefined),
})
export type ProjectsSearch = z.infer<typeof projectsSearch>
export const closedSearch = z.object({ owner: optId, from: optMonth, to: optMonth, t: z.string().max(4000).optional().catch(undefined) })
export const newProjectSearch = z.object({ account: optId })
export const mastersSearch = z.object({
  tab: z.enum(['structure', 'products', 'history', 'probability', ...MASTER_KIND_KEYS] as [string, ...string[]]).optional().catch(undefined),
})

// ---------- path params ----------
/** `/projects/$id` etc.: anything that is not a positive integer becomes 0, which the loader treats as not found. */
export const parseIdParam = (p: { id: string }) => ({ id: id.catch(0).parse(p.id) })
export const stringifyIdParam = (p: { id: number }) => ({ id: String(p.id) })
export const companyKind = z.enum(COMPANY_KIND_KEYS as [string, ...string[]])

// ---------- server-function inputs ----------
export const byId = z.object({ id })
export const credentials = z.object({ email: z.string().trim().toLowerCase().max(200), password: z.string().max(200) })
export const passwordChange = z.object({ current: z.string().max(200), password: z.string().max(200) })
export const form = formInput
export const updateById = z.object({ id, input: formInput })
export const createUnder = z.object({ parentId: id, input: formInput })
export const note = z.object({ id, note: z.string().max(5000), opportunityId: id.nullable().optional() })
export const similarName = z.object({ name: z.string().trim().max(200), exceptId: id.optional() })
export const similarCompany = z.object({ kind: companyKind, name: z.string().trim().max(200), exceptId: id.optional() })
export const createCompany = z.object({ kind: companyKind, input: formInput, allowDuplicate: z.boolean().optional() })
export const companyList = z.object({ kind: companyKind })
export const saveContact = z.object({ companyId: id, id: id.nullable(), input: formInput })
export const masterKind = z.enum(MASTER_KIND_KEYS as [string, ...string[]])
export const saveMaster = z.object({ kind: masterKind, id: id.nullable(), input: formInput })
export const setActive = z.object({ id, active: z.boolean() })
export const saveProduct = z.object({ id: id.nullable(), input: formInput })
export const addProduct = z.object({ input: formInput, allowDuplicate: z.boolean().optional() })
export const reviewProduct = z.object({ id, approve: z.boolean() })
export const saveWeights = z.object({ entries: z.record(z.string().max(40), z.coerce.number()) })
export const addCompetitor = z.object({ name: z.string().max(200), allowDuplicate: z.boolean().optional() })
export const addCity = z.object({ stateId: id, name: z.string().max(200), allowDuplicate: z.boolean().optional() })
export const similarCity = z.object({ stateId: id, name: z.string().max(200) })
export const projectFilters = z.object({
  q: optText, stage: optText, owner: optId, cluster: optText, account: optId, segment: optId, productSegment: optId,
  category: optId, convFrom: optMonth, convTo: optMonth, mustWin: z.boolean().optional(), dropped: z.coerce.boolean().optional(),
}).partial()
export const closedFilters = z.object({ stage: z.enum(['won', 'lost', 'dropped']), owner: optId, from: optMonth, to: optMonth })

const num = z.coerce.number().finite()
const winArea = z.object({
  areaId: id, qty: num, unitId: id, applicatorId: id.nullable().optional(), srcAreaId: id.nullable().optional(),
  lines: z.array(z.object({ productId: id, consumption: num, rate: num.nullable(), srcLineId: id.nullable().optional() })).max(50),
})
export const winOpportunity = z.object({
  id, input: formInput, areas: z.array(winArea).max(100),
  balance: z.enum(['open', 'lost', 'discard']).nullable().optional(), balanceConv: z.string().regex(MONTH).nullable().optional(),
})
export const saveAreas = z.object({
  id,
  areas: z.array(z.object({
    areaId: id,
    qty: num,
    unitId: id,
    applicatorId: id.nullable().optional(),
    lines: z.array(z.object({ productId: id, consumption: num, rate: num.nullable() })).max(50),
  })).max(100),
  changeReason: z.string().max(1000).optional(),
})

export const splitOpportunity = z.object({
  id, applicatorId: id, parts: z.array(z.object({ srcAreaId: id, qty: num })).max(100), reason: z.string().max(1000).optional(),
})

export const copyOpportunity = z.object({
  id, name: z.string().max(200), applicatorId: id.nullable().optional(), distributorId: id.nullable().optional(), expectedConv: z.string().regex(MONTH),
})

export const deleteWithConfirm = z.object({ id, confirmName: z.string().max(200).optional() })
export const dropProject = z.object({ id, reason: z.string().max(1000) })

// ---------- sales structure ----------
export const orgLevelInput = z.object({ id: id.nullable(), name: z.string().max(80), position: z.number().int().min(0).max(50).optional() })
export const orgLevelMove = z.object({ id, dir: z.union([z.literal(-1), z.literal(1)]) })
export const orgUnitInput = z.object({ id: id.nullable(), name: z.string().max(80), levelId: id, parentId: id.nullable() })
export const orgUnitActive = z.object({ id, active: z.boolean() })
export const orgSettingsInput = z.object({ regionLevelId: id.nullable().optional(), clusterLevelId: id.nullable().optional(), subtotalLevelIds: z.array(id).max(20).optional() })

const dateOrEmpty = z.string().trim().regex(/^(\d{4}-\d{2}-\d{2})?$/).catch('')
export const spaInput = z.object({
  id,
  input: z.object({
    customerSegmentId: id.nullable(), customerId: id.nullable(), customerCode: z.string().trim().max(40).catch(''),
    orc: z.string().trim().max(200).catch(''), paymentTermId: id.nullable(), validFrom: dateOrEmpty, validTill: dateOrEmpty,
    otherProducts: z.string().trim().max(500).catch(''), taxTermId: id.nullable(), remarks: z.string().trim().max(1000).catch(''),
    competitors: z.array(z.object({
      competitorId: id.nullable(), product: z.string().max(200).catch(''), packSize: z.coerce.number().nonnegative().nullable(),
      price: z.coerce.number().nonnegative().nullable(), qty: z.coerce.number().nonnegative().nullable(),
    })).max(20),
  }),
})

// ---------- order in hand ----------
export const OIH_STATUS_KEYS = ['active', 'on_hold', 'short_closed', 'completed'] as const
export const ordersSearch = z.object({
  owner: optId, status: z.enum(OIH_STATUS_KEYS).optional().catch(undefined), t: z.string().max(4000).optional().catch(undefined),
  /** the short-closed and completed orders (a separate page) instead of the active and on-hold ones */
  closed: z.literal(1).optional().catch(undefined),
})
export const orderFilters = z.object({ owner: optId, status: z.enum(OIH_STATUS_KEYS).optional() })
export const billingInput = z.object({
  id, billedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reference: z.string().max(80).catch(''), remarks: z.string().max(500).catch(''),
  lines: z.array(z.object({ productId: id, packs: z.coerce.number().nonnegative() })).max(200),
})
export const projectionInput = z.object({
  entries: z.array(z.object({
    opportunityId: id, productId: id, action: z.enum(['save', 'confirm', 'reset']),
    nextMonthPacks: z.coerce.number().nonnegative().optional(), // the rest of the projection is worked out from it
  })).min(1).max(2000),
})
export const executionInput = z.object({ id, execStart: z.string().max(7), durationMonths: z.coerce.number(), reason: z.string().max(500).catch('') })
export const windowInput = z.object({ mode: z.enum(['auto', 'open', 'closed']) })
export const projectionFilters = z.object({ owner: optId, order: optId })
export const projectionsSearch = z.object({ owner: optId, order: optId, due: z.coerce.boolean().optional().catch(undefined),
  /** full: every column (this year, spill over), read-only; the default entry view shows balance, next month and next 3 months */
  view: z.enum(['full']).optional().catch(undefined) })
export const orderStatusInput = z.object({ id, status: z.enum(OIH_STATUS_KEYS), reason: z.string().max(500).catch('') })
