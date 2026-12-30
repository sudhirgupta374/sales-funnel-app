// Shared definitions for masters and the sales log (browser and server).

export const ROLES = ['sales', 'manager', 'admin'] as const
export type Role = (typeof ROLES)[number]

export const MUST_WIN_LIMIT = 10

// ---------- simple masters (table master_items) ----------
export interface MasterKindDef {
  label: string
  /** singular, for buttons ("+ Add …") */
  one: string
  /** the master kind this one sits under (a MasterKind) */
  parent?: string
  /** a choice stored in `tag` */
  tag?: { label: string; options: [string, string][] }
  /** a tick stored in `flag` */
  flag?: string
  /** cost range in ₹ Cr (project categories) */
  range?: boolean
  /** a default area unit stored in `unitId` (application areas) */
  unit?: string
  hint?: string
}

export const MASTER_KINDS = {
  projectType: { label: 'Project types', one: 'project type' },
  projectStatus: { label: 'Project statuses', one: 'project status' },
  projectCategory: { label: 'Project categories', one: 'project category', range: true,
    hint: 'Each project gets the category whose range contains its cost (from inclusive, to exclusive). Projects below the lowest range can’t be created.' },
  businessSegment: { label: 'Business segments', one: 'business segment' },
  subSegment: { label: 'Business sub-segments', one: 'sub-segment', parent: 'businessSegment' },
  salesStatus: { label: 'Sales statuses', one: 'sales status',
    tag: { label: 'Stage', options: [['open', 'Open'], ['won', 'Won'], ['lost', 'Lost'], ['dropped', 'Dropped']] },
    hint: 'Locked statuses carry the Won / Lost / Dropped logic and can’t be changed. New statuses are always in the Open stage.' },
  specStatus: { label: 'Specification statuses', one: 'specification status', flag: 'Counts as specified' },
  competitor: { label: 'Competitors', one: 'competitor' },
  accountType: { label: 'Account types', one: 'account type',
    tag: { label: 'Project field', options: [['none', '—'], ['epc', 'EPC / civil contractor'], ['architect', 'Architect'], ['pmc', 'PMC']] },
    hint: 'The project field decides where accounts of this type can be picked on a project: EPC / civil contractor, Architect or PMC.' },
  coverage: { label: 'Coverage', one: 'coverage' },
  focusedSector: { label: 'Focused sectors', one: 'focused sector' },
  applicationArea: { label: 'Application areas', one: 'application area', unit: 'Default unit',
    hint: 'The default unit fills in automatically when the area is picked on an opportunity; it can still be changed there.' },
  unit: { label: 'Units', one: 'unit',
    tag: { label: 'Used for', options: [['area', 'Application areas'], ['product', 'Products'], ['both', 'Both']] } },
  productSegment: { label: 'Product segments', one: 'product segment' },
  productFamily: { label: 'Product families (Category 1)', one: 'product family', parent: 'productSegment',
    hint: 'Each product’s segment comes from its family.' },
  customerSegment: { label: 'Customer segments (SPA)', one: 'customer segment' },
  paymentTerm: { label: 'Payment terms (SPA)', one: 'payment term' },
  taxTerm: { label: 'Tax / freight terms (SPA)', one: 'tax / freight term', flag: 'Default on new SPAs' },
  state: { label: 'States', one: 'state', hint: 'States and union territories, for project and directory locations.' },
  city: { label: 'Cities', one: 'city', parent: 'state',
    hint: 'Each city sits under its state. Salespeople can add a missing city from a form (with the duplicate check).' },
  lossGroup: { label: 'Loss analysis groups', one: 'loss analysis group',
    hint: 'The columns of the Dashboard’s loss analysis (e.g. On price, On specs, Others). Each win / loss reason belongs to one.' },
  lostReason: { label: 'Win / loss reasons', one: 'win / loss reason', parent: 'lossGroup',
    tag: { label: 'Used for', options: [['both', 'Win and loss'], ['win', 'Win only'], ['loss', 'Loss only']] },
    hint: 'Marking an opportunity Won asks for its main reason from the Win reasons; Lost from the Loss reasons. The loss analysis group is the Dashboard column a loss counts under.' },

} satisfies Record<string, MasterKindDef>
export type MasterKind = keyof typeof MASTER_KINDS
/** How a master's names are capitalised (see textcase.ts); units keep exactly what was typed. */
export const masterCase = (kind: MasterKind): 'sentence' | 'title' | null =>
  kind === 'unit' ? null : kind === 'competitor' || kind === 'state' || kind === 'city' ? 'title' : 'sentence'
/** Lost reason given to the unawarded rest of a partially won opportunity. */
export const PARTIAL_AWARD = 'Partial award'
export const parentKind = (def: MasterKindDef) => def.parent as MasterKind | undefined
export const MASTER_KIND_KEYS = Object.keys(MASTER_KINDS) as MasterKind[]

export const STAGES = ['open', 'won', 'lost', 'dropped'] as const
export type Stage = (typeof STAGES)[number]
export const STAGE_LABEL: Record<Stage, string> = { open: 'Open', won: 'Won', lost: 'Lost', dropped: 'Dropped' }

// ---------- company directories (table companies) ----------
export const COMPANY_KINDS = {
  account: { label: 'Accounts', one: 'account' },
  partner: { label: 'Channel partners', one: 'channel partner' },
} as const
export type CompanyKind = keyof typeof COMPANY_KINDS
export const COMPANY_KIND_KEYS = Object.keys(COMPANY_KINDS) as CompanyKind[]

/** Project fields that pick from accounts, by the account type's "Project field" tag. */
export type AccountField = 'epc' | 'architect' | 'pmc'
export const ACCOUNT_FIELD_LABEL: Record<AccountField, string> = { epc: 'EPC / civil contractor', architect: 'Architect', pmc: 'PMC' }
/** The project field an account type feeds, from the accountType master entries. */
export const accountTypeField = (types: { name: string; tag: string }[], type: string | null | undefined): AccountField | null => {
  const t = types.find((x) => x.name.toLowerCase() === String(type ?? '').trim().toLowerCase())
  return t && t.tag !== 'none' && t.tag ? (t.tag as AccountField) : null
}

// ---------- calculations ----------
/** Packs needed: area qty × consumption, rounded up to whole packs (a pack size of 1 means no rounding). */
export const linePacks = (areaQty: number, consumption: number, packSize = 1) => {
  const raw = areaQty * consumption
  const size = packSize > 0 ? packSize : 1
  return Math.ceil(raw / size - 1e-9)
}
/** Product qty (in the pack unit): whole packs × pack size. */
export const lineQty = (areaQty: number, consumption: number, packSize = 1) =>
  packSize > 0 && packSize !== 1 ? linePacks(areaQty, consumption, packSize) * packSize : areaQty * consumption
/** Line value in ₹ lakhs = product qty (rounded up to whole packs) × price per unit ÷ 1,00,000. */
export const lineValueL = (areaQty: number, consumption: number, rate: number, packSize = 1) =>
  (lineQty(areaQty, consumption, packSize) * rate) / 1e5

export interface CategoryRange { id: number; name: string; minValue: number | null; maxValue: number | null; active: boolean }

/** The category whose range contains the cost (min inclusive, max exclusive), or null. */
export function categoryFor(cost: number | null | undefined, ranges: CategoryRange[]) {
  if (cost == null || !Number.isFinite(cost)) return null
  return ranges.find((r) => r.active && r.minValue != null && cost >= r.minValue && (r.maxValue == null || cost < r.maxValue)) ?? null
}

/** The lowest cost a project may have (the lowest active category's lower limit). */
export const minProjectCost = (ranges: CategoryRange[]) =>
  Math.min(...ranges.filter((r) => r.active && r.minValue != null).map((r) => r.minValue!), Infinity)

export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
export const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`

/** Can a Win / loss reason be used for this outcome? (blank = both) */
export const reasonFits = (tag: string | null | undefined, outcome: 'win' | 'loss') => !tag || tag === 'both' || tag === outcome

/** Price positions among bidders (L1 = lowest price). */
export const POSITIONS = ['L1', 'L2', 'L3', 'L4', 'L5', 'Not known'] as const
