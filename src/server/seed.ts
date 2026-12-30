import '@tanstack/react-start/server-only'
// Starting values for the masters and the product catalogue. A master kind is only seeded while it is empty,
// so an admin's renames and additions are never undone by a later migration.
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import type { DB } from './db.ts'
import { companies, masterItems, orgLevels, orgUnits, probabilityWeights, productLines, products, projects, settings, users } from './schema.ts'
import { syncUsers } from './org.ts'
import { DEFAULT_SPEC_POINTS, DEFAULT_STATUS_BASE, FACTORS, FALLBACK_STATUS_BASE, defaultKey } from '../lib/probability.ts'
import productCatalogue from './products.json' with { type: 'json' }
import { MASTER_KINDS, masterCase, PARTIAL_AWARD, type MasterKind } from '../lib/masters.ts'
import { tidyName } from '../lib/textcase.ts'
import { mergeDuplicateCompanies } from './masters.ts'
import { separateAreaApplicators } from './projects.ts'
import { STATES_AND_CITIES } from './locations.ts'

type Seed = { name: string; tag?: string; flag?: boolean; minValue?: number; maxValue?: number | null; locked?: boolean; parent?: string }

const BUSINESS_SEGMENTS: Record<string, string[]> = {
  BUILDINGS: ['RESIDENTIAL', 'COMMERCIAL', 'IT PARK', 'HOSPITAL', 'DATA CENTRE', 'HOTEL', 'EDUCATION', 'OTHERS'],
  INDUSTRY: ['METAL PROCESSING', 'CHEMICAL PROCESSING', 'REFINERY', 'AUTOMOBILE', 'PHARMA', 'F&B', 'WAREHOUSE', 'OTHERS'],
  INFRA: ['BULLET TRAIN', 'METRO', 'RAILWAY', 'DEFENCE', 'AIRPORTS', 'ROAD & BRIDGES', 'PORTS', 'OTHERS'],
}
const FAMILY_SEGMENT: Record<string, string> = {
  'Waterproofing System': 'WATERPROOFING',
  'Building Joints & Sealants': 'WATERPROOFING',
  'Admixtures & Surface Treatments': 'WATERPROOFING',
  'Industrial Flooring': 'FLOORING',
  'Repair & Restoration': 'REPAIRS',
  'Grouts & Anchors': 'REPAIRS',
}
const names = (...n: string[]): Seed[] => n.map((name) => ({ name }))
/** Win / loss reasons that apply to both outcomes. */
const bothWays = (...n: string[]): Seed[] => n.map((name) => ({ name, tag: 'both' }))

/** Payment terms: advance, then 15 to 120 days in steps of 15. */
/** The standard territories of the Mumbai cluster (Dashboard rows); admins edit them in Masters → Territories. */
/** The levels of the sales structure, top first (admins can rename, add and reorder them). */
export const ORG_LEVELS = ['Country', 'Zone', 'Region', 'Sub-region', 'Cluster', 'Sub-cluster', 'Territory']

export const TERRITORIES = ['CS_Mumbai Govt', 'CS_Navi Mumbai', 'CS_Repair Mumbai', 'CS_Infra Mumbai', 'CS_North Mumbai', 'CS_West Mumbai', 'CS_Central Mumbai']

export const PAYMENT_TERMS = ['Advance', ...Array.from({ length: 8 }, (_, i) => `${(i + 1) * 15} days`)]

/** In dependency order: parents before children. */
export const SEEDS: [MasterKind, Seed[]][] = [
  ['state', STATES_AND_CITIES.map(([name]) => ({ name }))],
  ['city', STATES_AND_CITIES.flatMap(([state, cities]) => cities.map((name) => ({ name, parent: state })))],
  ['projectType', names('PRIVATE', 'GOVT')],
  ['projectStatus', names('DESIGN', 'TENDERING', 'CONSTRUCTION', 'ON HOLD')],
  ['projectCategory', [
    { name: 'Mid-size', minValue: 20, maxValue: 100 },
    { name: 'Large', minValue: 100, maxValue: 2000 },
    { name: 'Mega', minValue: 2000, maxValue: 10000 },
    { name: 'Ultra Mega', minValue: 10000, maxValue: null },
  ]],
  ['businessSegment', names(...Object.keys(BUSINESS_SEGMENTS))],
  ['subSegment', Object.entries(BUSINESS_SEGMENTS).flatMap(([parent, subs]) => subs.map((name) => ({ name, parent })))],
  ['salesStatus', [
    { name: 'IN-PROCESS', tag: 'open', locked: true },
    { name: 'QUOTED', tag: 'open' },
    { name: 'NEGOTIATION', tag: 'open' },
    { name: 'WON', tag: 'won', locked: true },
    { name: 'LOST', tag: 'lost', locked: true },
    { name: 'DROPPED', tag: 'dropped', locked: true },
  ]],
  ['specStatus', [
    { name: 'NOT APPROVED' }, { name: 'GENERIC' }, { name: 'CLASS1', flag: true }, { name: 'CLASS2', flag: true },
    { name: 'APPROVED', flag: true }, { name: 'NA' },
  ]],
  ['accountType', [
    { name: 'Developer', tag: 'none' }, { name: 'EPC', tag: 'epc' }, { name: 'Contractor', tag: 'epc' }, { name: 'Architect', tag: 'architect' },
    { name: 'Consultant', tag: 'none' }, { name: 'PMC', tag: 'pmc' }, { name: 'Govt body', tag: 'none' }, { name: 'Industrial', tag: 'none' },
    { name: 'Others', tag: 'none' },
  ]],
  ['coverage', names('National', 'Regional', 'Local')],
  ['focusedSector', names('Buildings', 'Industry', 'Infra', 'Mixed')],
  ['applicationArea', names('RAFT', 'BASEMENT', 'R WALL', 'PODIUM', 'TERRACE', 'WET AREAS', 'WATER BODIES', 'COMM FLOORING',
    'IND FLOORING', 'REPAIRS', 'OTHERS')],
  ['unit', [
    { name: 'm²', tag: 'both' }, { name: 'rmt', tag: 'area' }, { name: 'nos', tag: 'area' },
    { name: 'Kg', tag: 'product' }, { name: 'm', tag: 'product' },
  ]],
  ['productSegment', names('WATERPROOFING', 'FLOORING', 'REPAIRS')],
  ['productFamily', Object.entries(FAMILY_SEGMENT).map(([name, parent]) => ({ name, parent }))],
  ['customerSegment', names('Contractor', 'Builder', 'Direct')],
  ['paymentTerm', names(...PAYMENT_TERMS)],
  ['taxTerm', [
    { name: 'Freight included, taxes extra', flag: true }, { name: 'Freight and taxes included' }, { name: 'Freight and taxes extra' },
  ]],
  ['lossGroup', names('On price', 'On specs', 'Others')],
  ['lostReason', bothWays('PRICE FACTOR', 'SPECIFICATION', 'PRODUCT COMPLIANCE', 'BRAND PULL', 'CREDENTIALS', 'SPEC BREAK',
    'TRI-PARTY WARRANTY', 'INHOUSE AGENCY', 'PA/PBA SELECTION', 'STAKEHOLDER INFLUENCE', 'SALES RINGFENCING', 'OTHERS')],
]

const PARENT_KIND: Partial<Record<MasterKind, MasterKind>> = { subSegment: 'businessSegment', productFamily: 'productSegment', city: 'state' }

/** Name → id for one kind, keyed in lower case (names get re-capitalised by tidyReference). */
async function idsByName(db: DB, kind: MasterKind) {
  const rows = await db.select({ id: masterItems.id, name: masterItems.name }).from(masterItems).where(eq(masterItems.kind, kind))
  const map = new Map(rows.map((r) => [r.name.toLowerCase(), r.id]))
  return { get: (name: string) => map.get(name.toLowerCase()), has: (name: string) => map.has(name.toLowerCase()) }
}

/**
 * Keeps names tidy: masters in sentence case ("Wet areas"), companies and competitors with each word capitalised
 * ("Lodha Group"). Units and products are left as they are. Safe to run repeatedly.
 */
export async function tidyReference(db: DB) {
  const rows = await db.select({ id: masterItems.id, kind: masterItems.kind, name: masterItems.name }).from(masterItems)
  for (const r of rows) {
    if (!(r.kind in MASTER_KINDS)) continue
    const style = masterCase(r.kind as MasterKind)
    if (!style) continue
    const name = tidyName(r.name, style)
    if (name !== r.name) await db.update(masterItems).set({ name }).where(eq(masterItems.id, r.id))
  }
  const cos = await db.select({ id: companies.id, name: companies.name, accountType: companies.accountType, coverage: companies.coverage, focusedSector: companies.focusedSector }).from(companies)
  for (const c of cos) {
    const next = {
      name: tidyName(c.name, 'title'), accountType: tidyName(c.accountType, 'sentence'),
      coverage: tidyName(c.coverage, 'sentence'), focusedSector: tidyName(c.focusedSector, 'sentence'),
    }
    if (next.name !== c.name || next.accountType !== c.accountType || next.coverage !== c.coverage || next.focusedSector !== c.focusedSector) {
      await db.update(companies).set(next).where(eq(companies.id, c.id))
    }
  }
}

// The starting lists below are written in capitals (as in the old Excel tracker); they get the app's spelling when first added
// ("IN-PROCESS" → "In-process", "WET AREAS" → "Wet areas"). Only these built-in lists are re-spelled; what users type is kept as typed.
const STARTER_SHORT = new Set(['PMC', 'EPC', 'PA', 'PBA', 'IT', 'PU', 'MMA', 'NA', 'RCC', 'HDPE', 'PVC', 'MEP', 'MCGM', 'LLP', 'HO', 'RO', 'MMRDA', 'CIDCO'])
const STARTER_SMALL = new Set(['a', 'an', 'and', 'of', 'the', 'for', 'in', 'on', 'at', 'to', 'by', 'or'])
function starterName(input: string, style: 'sentence' | 'title' | null): string {
  const s = String(input ?? '').replace(/\s+/g, ' ').trim()
  if (!style) return s
  const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
  let first = true
  return s.replace(/[\p{L}\p{N}&/'.]+/gu, (w) => {
    const isFirst = first
    first = false
    if (/[\d&/]/.test(w)) return w
    if (STARTER_SHORT.has(w.replace(/[.']/g, '').toUpperCase())) return w.toUpperCase()
    if (/\p{Ll}/u.test(w) && /\p{Lu}/u.test(w.slice(1))) return w
    if (style === 'title') return !isFirst && STARTER_SMALL.has(w.toLowerCase()) ? w.toLowerCase() : cap(w)
    return isFirst ? cap(w) : w.toLowerCase()
  })
}

export async function seedReference(db: DB) {
  await db.insert(settings).values([
    { key: 'fy_start_month', value: '4' },
    { key: 'company_name', value: 'Sales Funnel' },
  ]).onConflictDoNothing()

  const seeded = new Set<MasterKind>()
  for (const [kind, rows] of SEEDS) {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(masterItems).where(eq(masterItems.kind, kind))
    if (n > 0) continue
    seeded.add(kind)
    const parents = PARENT_KIND[kind] ? await idsByName(db, PARENT_KIND[kind]!) : null
    await db.insert(masterItems).values(rows.map((r, i) => ({
      kind, name: starterName(r.name, kind === 'unit' ? null : kind === 'competitor' || kind === 'state' || kind === 'city' ? 'title' : 'sentence'), tag: r.tag ?? '', flag: r.flag ?? false, minValue: r.minValue ?? null, maxValue: r.maxValue ?? null,
      locked: r.locked ?? false, sortOrder: i + 1, parentId: r.parent ? parents!.get(r.parent) ?? null : null,
    })))
  }

  await tidyReference(db)
  await matchLocations(db)
  await mergeDuplicateCompanies(db)

  // Payment terms (Dec 2026): top up an existing list to Advance, 15 … 120 days, once — later admin edits are kept.
  const [termsDone] = await db.select().from(settings).where(eq(settings.key, 'payment_terms_v2'))
  if (!termsDone && !seeded.has('paymentTerm')) {
    const have = await db.select({ id: masterItems.id, name: masterItems.name }).from(masterItems).where(eq(masterItems.kind, 'paymentTerm'))
    const byName = new Map(have.map((h) => [h.name.toLowerCase(), h.id]))
    for (const [i, name] of PAYMENT_TERMS.entries()) {
      const id = byName.get(name.toLowerCase())
      if (id) await db.update(masterItems).set({ sortOrder: i + 1 }).where(eq(masterItems.id, id))
      else await db.insert(masterItems).values({ kind: 'paymentTerm', name, sortOrder: i + 1 })
    }
    let next = PAYMENT_TERMS.length
    for (const h of have) if (!PAYMENT_TERMS.some((n) => n.toLowerCase() === h.name.toLowerCase())) await db.update(masterItems).set({ sortOrder: ++next }).where(eq(masterItems.id, h.id))
  }
  await db.insert(settings).values({ key: 'payment_terms_v2', value: '1' }).onConflictDoNothing()

  // One opportunity = one applicator (Dec 2026): areas that named their own applicator become separate opportunities, once.
  const [splitDone] = await db.select().from(settings).where(eq(settings.key, 'split_areas_v1'))
  if (!splitDone) {
    await separateAreaApplicators(db)
    await db.insert(settings).values({ key: 'split_areas_v1', value: '1' }).onConflictDoNothing()
  }

  // The lost reason used when the rest of a partially awarded opportunity is marked lost.
  const reasons = await idsByName(db, 'lostReason')
  if (!reasons.has(PARTIAL_AWARD)) {
    const [{ max }] = await db.select({ max: sql<number>`coalesce(max(${masterItems.sortOrder}), 0)::int` }).from(masterItems).where(eq(masterItems.kind, 'lostReason'))
    const [others] = await db.select({ id: masterItems.id }).from(masterItems).where(and(eq(masterItems.kind, 'lossGroup'), eq(masterItems.name, 'Others')))
    await db.insert(masterItems).values({ kind: 'lostReason', name: PARTIAL_AWARD, tag: 'loss', sortOrder: max + 1, parentId: others?.id ?? null })
  }

  // Dashboard (Dec 2026), once: each win / loss reason gets a loss-analysis group.
  const [dashDone] = await db.select().from(settings).where(eq(settings.key, 'dashboard_v1'))
  if (!dashDone) {
    const groups = await db.select().from(masterItems).where(eq(masterItems.kind, 'lossGroup'))
    const group = (n: string) => groups.find((g) => g.name.toLowerCase() === n)?.id ?? null
    const rs = await db.select().from(masterItems).where(eq(masterItems.kind, 'lostReason'))
    for (const r of rs.filter((x) => x.parentId == null)) {
      const n = r.name.toLowerCase()
      await db.update(masterItems).set({ parentId: n.includes('price') ? group('on price') : n.includes('spec') ? group('on specs') : group('others') }).where(eq(masterItems.id, r.id))
    }
    await db.insert(settings).values({ key: 'dashboard_v1', value: '1' }).onConflictDoNothing()
  }

  // Sales structure (Dec 2026), once: the seven levels and the starting tree. Territories come from the earlier
  // Territories master (or the standard Mumbai list), all under Mumbai 1; people are placed on their territory by name.
  const [orgDone] = await db.select().from(settings).where(eq(settings.key, 'org_v1'))
  if (!orgDone) {
    const levels: Record<string, number> = {}
    for (const [i, name] of ORG_LEVELS.entries()) {
      const [l] = await db.insert(orgLevels).values({ name, sortOrder: i + 1 }).returning()
      levels[name] = l.id
    }
    let order = 0
    const add = async (name: string, level: string, parentId: number | null) =>
      (await db.insert(orgUnits).values({ name, levelId: levels[level], parentId, sortOrder: ++order }).returning())[0].id
    const india = await add('India', 'Country', null)
    const i1 = await add('India-1', 'Zone', india)
    const i2 = await add('India-2', 'Zone', india)
    await add('North', 'Region', i1)
    const west = await add('West', 'Region', i1)
    for (const r of ['South', 'East', 'Central']) await add(r, 'Region', i2)
    const w1 = await add('West 1', 'Sub-region', west)
    await add('West 2', 'Sub-region', west)
    const mumbai = await add('Mumbai', 'Cluster', w1)
    const m1 = await add('Mumbai 1', 'Sub-cluster', mumbai)
    await add('Mumbai 2', 'Sub-cluster', mumbai)
    const old = await db.select({ name: masterItems.name }).from(masterItems).where(eq(masterItems.kind, 'territory')).orderBy(masterItems.sortOrder)
    const canonical = (n: string) => TERRITORIES.find((t) => t.toLowerCase() === n.toLowerCase()) ?? n
    const names = [...new Set([...old.map((t) => canonical(t.name)), ...TERRITORIES])]
    const people = await db.select({ id: users.id, territory: users.territory }).from(users)
    for (const t of new Set([...names, ...people.map((u) => u.territory.trim()).filter(Boolean)])) {
      if (names.indexOf(t) < 0 && !names.some((n) => n.toLowerCase() === t.toLowerCase())) names.push(t)
    }
    const tIds = new Map<string, number>()
    for (const t of names) if (![...tIds.keys()].some((k) => k.toLowerCase() === t.toLowerCase())) tIds.set(t, await add(t, 'Territory', m1))
    for (const u of people.filter((x) => x.territory.trim())) {
      const id = [...tIds.entries()].find(([k]) => k.toLowerCase() === u.territory.trim().toLowerCase())?.[1]
      if (id) await db.update(users).set({ unitId: id }).where(eq(users.id, u.id))
    }
    // People without a territory but with a cluster / region typed: placed on that cluster (e.g. a manager on Mumbai)
    await db.update(users).set({ unitId: mumbai }).where(and(isNull(users.unitId), sql`lower(replace(${users.cluster}, ' ', '')) = 'mumbai'`))
    for (const [k, v] of [['org_region_level', levels['Sub-region']], ['org_cluster_level', levels['Cluster']], ['org_subtotal_levels', `${levels['Cluster']},${levels['Region']}`]] as const)
      await db.insert(settings).values({ key: k, value: String(v) }).onConflictDoNothing()
    await db.delete(masterItems).where(inArray(masterItems.kind, ['territory', 'cluster'])) // replaced by the structure
    await syncUsers(db)
    await db.insert(settings).values({ key: 'org_v1', value: '1' }).onConflictDoNothing()
  }

  // Win-probability weightage: starting values for anything that has none yet (admin changes are kept).
  const all = await db.select({ id: masterItems.id, kind: masterItems.kind, name: masterItems.name, tag: masterItems.tag }).from(masterItems)
  const weights = [
    ...all.filter((x) => x.kind === 'salesStatus' && x.tag === 'open').map((x) => ({ key: `status:${x.id}`, points: DEFAULT_STATUS_BASE[defaultKey(x.name)] ?? FALLBACK_STATUS_BASE })),
    ...all.filter((x) => x.kind === 'specStatus').map((x) => ({ key: `spec:${x.id}`, points: DEFAULT_SPEC_POINTS[defaultKey(x.name)] ?? 0 })),
    ...FACTORS.map((f) => ({ key: f.key, points: f.def })),
  ]
  if (weights.length) await db.insert(probabilityWeights).values(weights).onConflictDoNothing()

  // Freshly seeded application areas default to m².
  const sqm = (await idsByName(db, 'unit')).get('m²')
  if (seeded.has('applicationArea') && sqm) {
    await db.update(masterItems).set({ unitId: sqm }).where(and(eq(masterItems.kind, 'applicationArea'), isNull(masterItems.unitId)))
  }

  await syncCatalogue(db)
}

type Sku = { sap: string; name: string; packType: string; packSize: number; unit: string; rate: number; family: string; category2: string; vap: boolean; focus: string }

/** "AquaArm 2C-P:-25Kgs" → "aquaarm2cp" (the product without its pack, letters and digits only). */
const baseKey = (name: string) => name.split(':-')[0].toLowerCase().replace(/[^a-z0-9]/g, '')
const fullKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '')

/**
 * Loads the SKU catalogue (products.json): adds SKUs whose SAP code isn't in the master yet (admins' edits to
 * existing ones are kept). Then moves product lines that still use an old product without a SAP code to the
 * matching SKU — the most common pack when several match, marked "check SKU" — and deactivates the old products.
 */
export async function syncCatalogue(db: DB) {
  // Units used by the catalogue (Ltr is new)
  let units = await idsByName(db, 'unit')
  if (!units.has('Ltr')) {
    const [{ max }] = await db.select({ max: sql<number>`coalesce(max(${masterItems.sortOrder}), 0)::int` }).from(masterItems).where(eq(masterItems.kind, 'unit'))
    await db.insert(masterItems).values({ kind: 'unit', name: 'Ltr', tag: 'product', sortOrder: max + 1 })
    units = await idsByName(db, 'unit')
  }
  const families = await idsByName(db, 'productFamily')
  const catalogue = (productCatalogue as Sku[]).filter((p) => units.has(p.unit) && families.has(p.family))
  const existing = new Set((await db.select({ sap: products.sapCode }).from(products).where(isNotNull(products.sapCode))).map((r) => r.sap))
  const rows = catalogue.filter((p) => !existing.has(p.sap)).map((p) => ({
    sapCode: p.sap, name: p.name, packType: p.packType, packSize: p.packSize, unitId: units.get(p.unit)!, rate: p.rate,
    familyId: families.get(p.family)!, category2: p.category2, vap: p.vap, focus: p.focus,
  }))
  for (let i = 0; i < rows.length; i += 100) await db.insert(products).values(rows.slice(i, i + 100)).onConflictDoNothing()

  // Old products (no SAP code) → SKUs
  const old = await db.select().from(products).where(and(isNull(products.sapCode), eq(products.active, true)))
  if (!old.length) return
  const skus = await db.select().from(products).where(isNotNull(products.sapCode))
  for (const o of old) {
    const k = fullKey(o.name)
    let candidates = skus.filter((s) => baseKey(s.name) === k)
    if (!candidates.length) candidates = skus.filter((s) => fullKey(s.name).startsWith(k))
    const sameUnit = candidates.filter((s) => s.unitId === o.unitId)
    if (sameUnit.length) candidates = sameUnit
    if (candidates.length) {
      const count = new Map<number, number>()
      for (const c of candidates) count.set(c.packSize, (count.get(c.packSize) ?? 0) + 1)
      const pack = [...count.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0]
      const pick = candidates.filter((c) => c.packSize === pack).sort((a, b) => a.name.localeCompare(b.name))[0]
      await db.update(productLines).set({ productId: pick.id, rate: pick.rate, packSize: pick.packSize, skuCheck: candidates.length > 1 })
        .where(eq(productLines.productId, o.id))
    }
    await db.update(products).set({ active: false, updatedAt: new Date() }).where(eq(products.id, o.id))
  }
}

/**
 * Typed states and cities (from before the States / Cities masters) are matched to the master names, ignoring
 * capitals and spaces, so the dropdowns show them; anything not in the lists is left as it was.
 */
export async function matchLocations(db: DB) {
  const rows = await db.select({ kind: masterItems.kind, name: masterItems.name }).from(masterItems)
    .where(sql`${masterItems.kind} in ('state', 'city')`)
  const k = (v: string) => v.toLowerCase().replace(/[^a-z]/g, '')
  const states = new Map(rows.filter((r) => r.kind === 'state').map((r) => [k(r.name), r.name]))
  const cities = new Map(rows.filter((r) => r.kind === 'city').map((r) => [k(r.name), r.name]))
  const fix = (map: Map<string, string>, v: string) => (v ? map.get(k(v)) ?? v : v)
  for (const t of [projects, companies, users] as const) {
    const list = await db.select({ id: t.id, state: t.state, city: t.city }).from(t)
    for (const r of list) {
      const state = fix(states, r.state), city = fix(cities, r.city)
      if (state !== r.state || city !== r.city) await db.update(t).set({ state, city }).where(eq(t.id, r.id))
    }
  }
}
