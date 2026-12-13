// Validation schemas shared by the browser and the server.
// - Search-param schemas never throw: a bad value in the URL (e.g. ?owner=abc) is dropped, not shown as an error page.
// - Server-function schemas run on the server for every call, so the handlers only ever see well-formed input.
//   Field-level rules for deals, orders, accounts and partners live in src/server/fields.ts (clean()).
import { z } from 'zod'
import { SALES_STATUSES } from './lookups.ts'

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/

// ---------- building blocks ----------
const id = z.coerce.number().int().positive()
const optText = z.string().trim().min(1).max(200).optional().catch(undefined)
const optId = id.optional().catch(undefined)
const optMonth = z.string().regex(MONTH).optional().catch(undefined)
/** Free-form form input; each service validates the individual fields. */
const formInput = z.record(z.string(), z.unknown()).catch({})

// ---------- search params ----------
export const DEAL_STATUS_FILTERS = ['open', '', 'closed', ...SALES_STATUSES] as const

export const dashboardSearch = z.object({ cluster: optText, owner: optId })
export const winLossSearch = z.object({ from: optMonth })
export const newDealSearch = z.object({ account: optId })
export const dealsSearch = z.object({
  q: optText,
  /** undefined = open deals (the default view); '' = all deals */
  status: z.enum(DEAL_STATUS_FILTERS).optional().catch(undefined),
  segment: optText,
  productSegment: optText,
  owner: optId,
  convFrom: optMonth,
  convTo: optMonth,
})
export type DealsSearch = z.infer<typeof dealsSearch>

// ---------- path params ----------
/** `/deals/$id`, `/accounts/$id`: anything that is not a positive integer becomes 0, which the loader treats as not found. */
export const parseIdParam = (p: { id: string }) => ({ id: id.catch(0).parse(p.id) })
export const stringifyIdParam = (p: { id: number }) => ({ id: String(p.id) })

// ---------- server-function inputs ----------
export const byId = z.object({ id })
export const credentials = z.object({ email: z.string().trim().toLowerCase().max(200), password: z.string().max(200) })
export const passwordChange = z.object({ current: z.string().max(200), password: z.string().max(200) })
export const form = formInput
export const updateById = z.object({ id, input: formInput })
export const productActive = z.object({ id, active: z.boolean() })
export const note = z.object({ id, note: z.string().max(5000) })
export const directoryKind = z.enum(['accounts', 'channelPartners'])
export const saveDirectory = z.object({ kind: directoryKind, id: id.nullable(), input: formInput })
export const deleteDirectory = z.object({ kind: directoryKind, id })
export const viewFilter = z.object({ cluster: optText, owner: optId, from: optMonth })
export const dealFilters = z.object({
  q: optText, status: optText, segment: optText, productSegment: optText, spec: optText, category: optText,
  owner: optId, cluster: optText, account: optId, mustWin: z.boolean().optional(), convFrom: optMonth, convTo: optMonth,
}).partial()
