import '@tanstack/react-start/server-only'
// Starting values for the masters and the product catalogue. A master kind is only seeded while it is empty,
// so an admin's renames and additions are never undone by a later migration.
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import type { DB } from './db.ts'
import { companies, masterItems, probabilityWeights, productLines, products, projects, settings, users } from './schema.ts'
import { DEFAULT_SPEC_POINTS, DEFAULT_STATUS_BASE, FACTORS, FALLBACK_STATUS_BASE, defaultKey } from '../lib/probability.ts'
import productCatalogue from './products.json' with { type: 'json' }
import { masterCase, PARTIAL_AWARD, type MasterKind } from '../lib/masters.ts'
import { tidyName } from '../lib/textcase.ts'
import { mergeDuplicateCompanies } from './masters.ts'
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
  ['consultantRole', names('Architect', 'Project management consultant', 'Cost consultant', 'Structural consultant')],
  ['applicationArea', names('RAFT', 'BASEMENT', 'R WALL', 'PODIUM', 'TERRACE', 'WET AREAS', 'WATER BODIES', 'COMM FLOORING',
    'IND FLOORING', 'REPAIRS', 'OTHERS')],
  ['unit', [
    { name: 'm²', tag: 'both' }, { name: 'rmt', tag: 'area' }, { name: 'nos', tag: 'area' },
    { name: 'Kg', tag: 'product' }, { name: 'm', tag: 'product' },
  ]],
  ['productSegment', names('WATERPROOFING', 'FLOORING', 'REPAIRS')],
  ['productFamily', Object.entries(FAMILY_SEGMENT).map(([name, parent]) => ({ name, parent }))],
  ['customerSegment', names('Contractor', 'Builder', 'Direct')],
  ['paymentTerm', names('Advance', '30 days', '45 days', '60 days', '90 days')],
  ['taxTerm', [
    { name: 'Freight included, taxes extra', flag: true }, { name: 'Freight and taxes included' }, { name: 'Freight and taxes extra' },
  ]],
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
      kind, name: r.name, tag: r.tag ?? '', flag: r.flag ?? false, minValue: r.minValue ?? null, maxValue: r.maxValue ?? null,
      locked: r.locked ?? false, sortOrder: i + 1, parentId: r.parent ? parents!.get(r.parent) ?? null : null,
    })))
  }

  await tidyReference(db)
  await matchLocations(db)
  await mergeDuplicateCompanies(db)

  // The lost reason used when the rest of a partially awarded opportunity is marked lost.
  const reasons = await idsByName(db, 'lostReason')
  if (!reasons.has(PARTIAL_AWARD)) {
    const [{ max }] = await db.select({ max: sql<number>`coalesce(max(${masterItems.sortOrder}), 0)::int` }).from(masterItems).where(eq(masterItems.kind, 'lostReason'))
    await db.insert(masterItems).values({ kind: 'lostReason', name: PARTIAL_AWARD, tag: 'loss', sortOrder: max + 1 })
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
