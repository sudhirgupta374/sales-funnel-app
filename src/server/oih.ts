import '@tanstack/react-start/server-only'
// Order in hand (OIH): every won opportunity is an order. Quantities are kept per SKU (packs), so billing stays
// attached to its product even if the won scope is edited later.
// - Billing: any number of entries (one per PO / invoice), in packs; totals from award, this calendar year (Jan–today)
//   and by month. Values = packs × the order's price per pack (invoice differences are audited outside the app).
// - Projections (own menu; monthly cycle, made 22–25 for the next month; history kept): packs for the cycle's calendar
//   year and its next 3 months, either typed (manual) or the automatic spread confirmed. Until saved for the cycle,
//   the live automatic values count (and the order is due). Balance = ordered − billed from award; spill over = balance − this year.
// - Status: active, on hold, short-closed (with a reason), completed (automatically when everything is billed).
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import type { DB } from './db.ts'
import {
  activity, applicationAreas, billingEntries, companies, masterItems, opportunities, productLines, products, projections, projects, settings, users,
  type PublicUser,
} from './schema.ts'
import { ForbiddenError, NotFoundError, ValidationError } from './errors.ts'
import { isManager } from './access.ts'
import { listMasters } from './masters.ts'
import { listProjects, loadOpportunity, type ProjectFilters } from './projects.ts'
import { linePacks, MONTH } from '../lib/masters.ts'
import { autoProjection, canProject, cycleMonths, projectionCycle, WINDOW_MODES } from '../lib/oih.ts'

export const OIH_STATUSES = { active: 'Active', on_hold: 'On hold', short_closed: 'Short-closed', completed: 'Completed' } as const
export type OihStatus = keyof typeof OIH_STATUSES

const todayIST = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) // YYYY-MM-DD
const DATE = /^\d{4}-\d{2}-\d{2}$/

export interface OrderLine {
  productId: number; product: string; sapCode: string; packType: string; packSize: number; unit: string; segment: string
  areas: string; areaQty: number | ''; areaUnit: string
  packs: number; pricePerPack: number; ratePerUnit: number; valueL: number
  billedPacks: number; ytdPacks: number; balancePacks: number
  /**
   * This cycle's projection: what counts (saved, else live auto), the live automatic values, and what was saved.
   * projection: manual (typed) · confirmed (auto confirmed) · frozen (auto values fixed when the window closed, not
   * confirmed by anyone) · auto (live, not saved yet) · none (no execution details: to be typed) · closed (order closed).
   */
  nextMonthPacks: number; cyPacks: number; next3Packs: number; spillPacks: number
  projection: 'manual' | 'confirmed' | 'frozen' | 'auto' | 'none' | 'closed'
  auto: Projection | null
  saved: (Projection & { source: string; by: string; at: Date }) | null
}
interface Projection { nextMonthPacks: number; cyPacks: number; next3Packs: number }
const userSaved = (l: OrderLine) => !!l.saved && l.saved.source !== 'auto'
const PROJECTED = ['active', 'on_hold']

/** Builds the order lines (per SKU) of won opportunities, with billing and the latest projections. */
async function buildOrders(db: DB, opps: { id: number; execStart: string; durationMonths: number | null; oihStatus: string }[], asOf?: string) {
  const ids = opps.map((o) => o.id)
  const out = new Map<number, OrderLine[]>()
  if (!ids.length) return out
  const m = new Map((await listMasters(db)).map((x) => [x.id, x]))
  const [lines, bills, projs] = await Promise.all([
    db.select({
      opportunityId: applicationAreas.opportunityId, areaId: applicationAreas.areaId, areaQty: applicationAreas.qty, areaUnitId: applicationAreas.unitId,
      consumption: productLines.consumption, rate: productLines.rate, packSize: productLines.packSize,
      productId: products.id, name: products.name, sapCode: products.sapCode, packType: products.packType, unitId: products.unitId, familyId: products.familyId,
    }).from(productLines).innerJoin(applicationAreas, eq(applicationAreas.id, productLines.applicationAreaId))
      .innerJoin(products, eq(products.id, productLines.productId))
      .where(inArray(applicationAreas.opportunityId, ids)).orderBy(asc(applicationAreas.sortOrder), asc(productLines.sortOrder)),
    db.select().from(billingEntries).where(inArray(billingEntries.opportunityId, ids)).then((b) => (asOf ? b.filter((x) => x.billedOn <= asOf) : b)),
    db.select({ opportunityId: projections.opportunityId, productId: projections.productId, cycle: projections.cycle,
      nextMonthPacks: projections.nextMonthPacks, cyPacks: projections.cyPacks,
      next3Packs: projections.next3Packs, source: projections.source, createdAt: projections.createdAt, userName: users.name })
      .from(projections).leftJoin(users, eq(users.id, projections.createdBy))
      .where(and(inArray(projections.opportunityId, ids), eq(projections.cycle, projectionCycle(todayIST()).cycle)))
      .orderBy(desc(projections.createdAt), desc(projections.id)),
  ])
  const today = todayIST(), year = today.slice(0, 4)
  const { cycle } = projectionCycle(today)
  const name = (id: number | null | undefined) => (id ? m.get(id)?.name ?? '' : '')
  for (const o of opps) {
    const byProduct = new Map<number, OrderLine & { areaNames: Set<string>; areaUnits: Set<number> }>()
    for (const l of lines.filter((x) => x.opportunityId === o.id)) {
      const packs = linePacks(l.areaQty, l.consumption, l.packSize)
      let row = byProduct.get(l.productId)
      if (!row) {
        row = {
          productId: l.productId, product: l.name, sapCode: l.sapCode ?? '', packType: l.packType, packSize: l.packSize, unit: name(l.unitId),
          segment: name(m.get(l.familyId)?.parentId), areas: '', areaQty: 0, areaUnit: '', packs: 0, pricePerPack: 0, ratePerUnit: 0, valueL: 0,
          billedPacks: 0, ytdPacks: 0, balancePacks: 0, nextMonthPacks: 0, cyPacks: 0, next3Packs: 0, spillPacks: 0, projection: 'none', auto: null, saved: null,
          areaNames: new Set(), areaUnits: new Set(),
        }
        byProduct.set(l.productId, row)
      }
      row.packs += packs
      row.valueL += (packs * l.packSize * l.rate) / 1e5
      row.areaNames.add(name(l.areaId))
      row.areaUnits.add(l.areaUnitId)
      row.areaQty = (row.areaQty as number) + l.areaQty
    }
    // Billing of products no longer in the scope still shows (ordered 0)
    for (const b of bills.filter((x) => x.opportunityId === o.id && !byProduct.has(x.productId))) {
      const [p] = await db.select().from(products).where(eq(products.id, b.productId))
      byProduct.set(b.productId, {
        productId: p.id, product: p.name, sapCode: p.sapCode ?? '', packType: p.packType, packSize: p.packSize, unit: name(p.unitId),
        segment: name(m.get(p.familyId)?.parentId), areas: '', areaQty: '', areaUnit: '', packs: 0, pricePerPack: p.rate * p.packSize, ratePerUnit: p.rate, valueL: 0,
        billedPacks: 0, ytdPacks: 0, balancePacks: 0, nextMonthPacks: 0, cyPacks: 0, next3Packs: 0, spillPacks: 0, projection: 'none', auto: null, saved: null,
        areaNames: new Set(), areaUnits: new Set(),
      })
    }
    const rows: OrderLine[] = []
    for (const r of byProduct.values()) {
      if (r.packs > 0) r.pricePerPack = (r.valueL * 1e5) / r.packs
      r.ratePerUnit = r.packSize > 0 ? r.pricePerPack / r.packSize : r.pricePerPack
      const mine = bills.filter((b) => b.opportunityId === o.id && b.productId === r.productId)
      r.billedPacks = mine.reduce((s, b) => s + b.packs, 0)
      r.ytdPacks = mine.filter((b) => b.billedOn.startsWith(year) && b.billedOn <= today).reduce((s, b) => s + b.packs, 0)
      r.balancePacks = Math.max(0, r.packs - r.billedPacks)
      if (PROJECTED.includes(o.oihStatus)) {
        r.auto = autoProjection(r.balancePacks, o.execStart, o.durationMonths, cycle)
        const latest = projs.find((p) => p.opportunityId === o.id && p.productId === r.productId)
        if (latest) r.saved = { nextMonthPacks: latest.nextMonthPacks, cyPacks: latest.cyPacks, next3Packs: latest.next3Packs, source: latest.source, by: latest.userName ?? '', at: latest.createdAt }
        const use = r.saved ?? r.auto
        r.projection = r.saved ? (r.saved.source === 'confirmed' ? 'confirmed' : r.saved.source === 'auto' ? 'frozen' : 'manual') : r.auto ? 'auto' : 'none'
        r.nextMonthPacks = use?.nextMonthPacks ?? 0
        r.cyPacks = use?.cyPacks ?? 0
        r.next3Packs = use?.next3Packs ?? 0
        r.spillPacks = Math.max(0, r.balancePacks - r.cyPacks)
      } else r.projection = 'closed' // completed / short-closed: nothing more to project
      const units = [...r.areaUnits]
      rows.push({
        ...r, areas: [...r.areaNames].filter(Boolean).join(', '),
        areaQty: units.length === 1 ? r.areaQty : '', areaUnit: units.length === 1 ? name(units[0]) : '',
        areaNames: undefined, areaUnits: undefined,
      } as unknown as OrderLine)
    }
    out.set(o.id, rows)
  }
  return out
}

const sumL = (rows: OrderLine[], packs: (r: OrderLine) => number) => rows.reduce((s, r) => s + (packs(r) * r.pricePerPack) / 1e5, 0)
function totals(rows: OrderLine[]) {
  return {
    valueL: rows.reduce((s, r) => s + r.valueL, 0), billedL: sumL(rows, (r) => r.billedPacks), ytdL: sumL(rows, (r) => r.ytdPacks),
    balanceL: sumL(rows, (r) => r.balancePacks),
  }
}

async function wonStatusIds(db: DB) {
  return (await db.select({ id: masterItems.id }).from(masterItems).where(and(eq(masterItems.kind, 'salesStatus'), eq(masterItems.tag, 'won')))).map((x) => x.id)
}

/** The won opportunity behind an order (owner or manager). */
async function loadOrder(db: DB, user: PublicUser, id: number) {
  const o = await loadOpportunity(db, user, id)
  if (!(await wonStatusIds(db)).includes(o.salesStatusId)) throw new NotFoundError('This opportunity is not won, so it has no order')
  return o
}

/** Due: an active or on-hold order with a product still to bill that has no saved projection for this cycle. */
const isDue = (status: string, rows: OrderLine[]) => PROJECTED.includes(status) && rows.some((r) => r.balancePacks > 0 && !userSaved(r))

/** The admin's window setting: by the dates (default), open now, or closed now. */
async function windowMode(db: DB) {
  const [row] = await db.select().from(settings).where(eq(settings.key, 'projection_window'))
  return row && row.value in WINDOW_MODES ? row.value : 'auto'
}

/**
 * Once the window has closed (from the 26th), fixes the automatic values of every product nobody saved, so the
 * cycle keeps scientifically worked-out numbers even when a salesperson misses it. Balances are taken as on the
 * 25th. Runs once per cycle (the first request after the close claims it).
 */
async function ensureFrozen(db: DB) {
  const info = projectionCycle(todayIST())
  if (info.state === 'open') return
  const claimed = await db.insert(settings).values({ key: 'projection_frozen', value: info.cycle })
    .onConflictDoUpdate({ target: settings.key, set: { value: info.cycle }, setWhere: sql`${settings.value} <> ${info.cycle}` })
    .returning({ key: settings.key })
  if (!claimed.length) return
  const won = await wonStatusIds(db)
  if (!won.length) return
  const opps = await db.select({ id: opportunities.id, execStart: opportunities.execStart, durationMonths: opportunities.durationMonths, oihStatus: opportunities.oihStatus })
    .from(opportunities).where(and(inArray(opportunities.salesStatusId, won), inArray(opportunities.oihStatus, PROJECTED)))
  const orders = await buildOrders(db, opps, info.windowTo)
  const rows = opps.flatMap((o) => (orders.get(o.id) ?? []).filter((l) => !l.saved && l.auto && l.balancePacks > 0)
    .map((l) => ({ opportunityId: o.id, productId: l.productId, month: info.windowTo.slice(0, 7), cycle: info.cycle, source: 'auto', ...l.auto! })))
  if (rows.length) await db.insert(projections).values(rows)
}

export async function listOrders(db: DB, user: PublicUser, f: { owner?: number; status?: string } = {}) {
  const won = await wonStatusIds(db)
  if (!won.length) return []
  const rows = await db.select({
    id: opportunities.id, name: opportunities.name, projectId: projects.id, projectName: projects.name, ownerId: projects.ownerId,
    ownerName: users.name, accountName: companies.name, outcomeMonth: opportunities.outcomeMonth, oihStatus: opportunities.oihStatus,
    execStart: opportunities.execStart, durationMonths: opportunities.durationMonths,
  }).from(opportunities).innerJoin(projects, eq(projects.id, opportunities.projectId)).innerJoin(users, eq(users.id, projects.ownerId))
    .leftJoin(companies, eq(companies.id, projects.accountId))
    .where(and(inArray(opportunities.salesStatusId, won), isManager(user) ? undefined : eq(projects.ownerId, user.id),
      f.owner && isManager(user) ? eq(projects.ownerId, f.owner) : undefined, f.status ? eq(opportunities.oihStatus, f.status) : undefined))
    .orderBy(desc(opportunities.outcomeMonth), desc(opportunities.id))
  const orders = await buildOrders(db, rows)
  return rows.map((o) => {
    const lines = orders.get(o.id) ?? []
    return { ...o, ...totals(lines), due: isDue(o.oihStatus, lines) }
  })
}
export type OrderRow = Awaited<ReturnType<typeof listOrders>>[number]

export async function getOrder(db: DB, user: PublicUser, id: number) {
  await ensureFrozen(db)
  const o = await loadOrder(db, user, id)
  const lines = (await buildOrders(db, [o])).get(o.id) ?? []
  const [bills, projs] = await Promise.all([
    db.select({ ...billingCols, productName: products.name, userName: users.name }).from(billingEntries)
      .innerJoin(products, eq(products.id, billingEntries.productId)).leftJoin(users, eq(users.id, billingEntries.createdBy))
      .where(eq(billingEntries.opportunityId, o.id)).orderBy(desc(billingEntries.billedOn), desc(billingEntries.id)),
    db.select({ id: projections.id, month: projections.month, cycle: projections.cycle, source: projections.source, productId: projections.productId,
      productName: products.name, nextMonthPacks: projections.nextMonthPacks, cyPacks: projections.cyPacks, next3Packs: projections.next3Packs, createdAt: projections.createdAt, userName: users.name }).from(projections)
      .innerJoin(products, eq(products.id, projections.productId)).leftJoin(users, eq(users.id, projections.createdBy))
      .where(eq(projections.opportunityId, o.id)).orderBy(desc(projections.createdAt), desc(projections.id)),
  ])
  // Billing by month (for reporting)
  const byMonth = new Map<string, number>()
  for (const b of bills) {
    const l = lines.find((x) => x.productId === b.productId)
    byMonth.set(b.billedOn.slice(0, 7), (byMonth.get(b.billedOn.slice(0, 7)) ?? 0) + (b.packs * (l?.pricePerPack ?? 0)) / 1e5)
  }
  return {
    id: o.id, name: o.name, projectId: o.projectId, projectName: o.projectName, ownerId: o.ownerId, ownerName: o.ownerName,
    outcomeMonth: o.outcomeMonth, execStart: o.execStart, durationMonths: o.durationMonths, wonValueL: o.wonValueL,
    status: o.oihStatus as OihStatus, reason: o.oihReason, lines, totals: totals(lines), due: isDue(o.oihStatus, lines),
    billing: bills, projections: projs, billingByMonth: [...byMonth.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([month, valueL]) => ({ month, valueL })),
  }
}
export type OrderDetail = Awaited<ReturnType<typeof getOrder>>

const billingCols = {
  id: billingEntries.id, productId: billingEntries.productId, billedOn: billingEntries.billedOn, packs: billingEntries.packs,
  reference: billingEntries.reference, remarks: billingEntries.remarks, createdBy: billingEntries.createdBy, createdAt: billingEntries.createdAt,
}
const log = (db: DB, projectId: number, userId: number, note: string, opportunityId: number) =>
  db.insert(activity).values({ projectId, opportunityId, userId, note })

/** After billing changes: completed when everything is billed; back to active if billing was removed. */
async function settleStatus(db: DB, user: PublicUser, o: { id: number; projectId: number }) {
  const [row] = await db.select({ status: opportunities.oihStatus, execStart: opportunities.execStart, durationMonths: opportunities.durationMonths })
    .from(opportunities).where(eq(opportunities.id, o.id))
  const lines = (await buildOrders(db, [{ id: o.id, ...row, oihStatus: row.status }])).get(o.id) ?? []
  const done = lines.length > 0 && lines.every((l) => l.balancePacks <= 0)
  if (row.status === 'active' && done) {
    await db.update(opportunities).set({ oihStatus: 'completed', oihReason: '' }).where(eq(opportunities.id, o.id))
    await log(db, o.projectId, user.id, 'Order completed (everything billed)', o.id)
  } else if (row.status === 'completed' && !done) {
    await db.update(opportunities).set({ oihStatus: 'active' }).where(eq(opportunities.id, o.id))
    await log(db, o.projectId, user.id, 'Order active again (balance left to bill)', o.id)
  }
}

export interface BillingInput { billedOn: string; reference: string; remarks: string; lines: { productId: number; packs: number }[] }

/** Records billing (one PO / invoice): packs per SKU. Billing above the ordered quantity is allowed. */
export async function addBilling(db: DB, user: PublicUser, id: number, input: BillingInput) {
  const o = await loadOrder(db, user, id)
  if (!DATE.test(input.billedOn)) throw new ValidationError('Give the billing date')
  if (input.billedOn > todayIST()) throw new ValidationError('The billing date can’t be in the future')
  const lines = (await buildOrders(db, [o])).get(o.id) ?? []
  const entries = input.lines.filter((l) => l.packs > 0)
  if (!entries.length) throw new ValidationError('Enter the packs billed for at least one product')
  for (const e of entries) {
    if (!lines.some((l) => l.productId === e.productId)) throw new ValidationError('A product is not on this order')
    if (!Number.isFinite(e.packs) || e.packs > 1e7) throw new ValidationError('Packs must be a number')
  }
  await db.insert(billingEntries).values(entries.map((e) => ({
    opportunityId: o.id, productId: e.productId, billedOn: input.billedOn, packs: e.packs,
    reference: String(input.reference ?? '').trim().slice(0, 80), remarks: String(input.remarks ?? '').trim().slice(0, 500), createdBy: user.id,
  })))
  const what = entries.map((e) => { const l = lines.find((x) => x.productId === e.productId)!; return `${e.packs} ${l.packType || 'packs'} ${l.product}` }).join(', ')
  await log(db, o.projectId, user.id, `Billing recorded ${input.billedOn}${input.reference ? ` (${input.reference})` : ''}: ${what}`, o.id)
  await settleStatus(db, user, o)
  return getOrder(db, user, o.id)
}

/** Removes a billing entry (whoever made it, or a manager). */
export async function deleteBilling(db: DB, user: PublicUser, entryId: number) {
  const [b] = await db.select().from(billingEntries).where(eq(billingEntries.id, entryId))
  if (!b) throw new NotFoundError('Billing entry not found')
  const o = await loadOrder(db, user, b.opportunityId)
  if (b.createdBy !== user.id && !isManager(user)) throw new ForbiddenError('Only whoever recorded it, or a manager, can remove a billing entry')
  await db.delete(billingEntries).where(eq(billingEntries.id, entryId))
  await log(db, o.projectId, user.id, `Billing entry removed: ${b.billedOn}${b.reference ? ` (${b.reference})` : ''}, ${b.packs} packs`, o.id)
  await settleStatus(db, user, o)
}

// ---------- Projections menu ----------
/** Every active or on-hold order (owner's own; managers everyone's) with what is left to bill and this cycle's projection. */
export async function listProjections(db: DB, user: PublicUser, f: { owner?: number; order?: number } = {}) {
  await ensureFrozen(db)
  const today = todayIST()
  const cycleInfo = projectionCycle(today)
  const mode = await windowMode(db)
  const orders = (await listOrders(db, user, { owner: f.owner })).filter((o) => PROJECTED.includes(o.oihStatus) && (!f.order || o.id === f.order))
  const lines = await buildOrders(db, orders)
  return {
    ...cycleInfo, ...cycleMonths(cycleInfo.cycle), today, mode, canEdit: canProject(mode, cycleInfo.state, isManager(user)),
    orders: orders.map((o) => {
      const rows = (lines.get(o.id) ?? []).filter((l) => l.balancePacks > 0 || l.saved)
      return { id: o.id, name: o.name, projectId: o.projectId, projectName: o.projectName, ownerId: o.ownerId, ownerName: o.ownerName,
        oihStatus: o.oihStatus, execStart: o.execStart, durationMonths: o.durationMonths, due: isDue(o.oihStatus, rows), lines: rows }
    }).filter((o) => o.lines.length),
  }
}
export type ProjectionList = Awaited<ReturnType<typeof listProjections>>

export interface ProjectionEntry {
  opportunityId: number; productId: number; action: 'save' | 'confirm' | 'reset'; nextMonthPacks?: number; cyPacks?: number; next3Packs?: number
}

/**
 * Saves this cycle's projections, for any number of orders at once: typed values (manual), the automatic values
 * confirmed (they then stay fixed for the cycle), or a reset back to the live automatic values.
 */
export async function saveProjections(db: DB, user: PublicUser, entries: ProjectionEntry[]) {
  if (!entries.length) throw new ValidationError('Nothing to save')
  await ensureFrozen(db)
  const { cycle, state } = projectionCycle(todayIST())
  if (!canProject(await windowMode(db), state, isManager(user)))
    throw new ForbiddenError(state === 'manager' ? 'The window closed on the 25th: only a manager can change projections today' : 'The projection window is closed')
  const { crossesYear } = cycleMonths(cycle)
  const byOrder = new Map<number, ProjectionEntry[]>()
  for (const e of entries) byOrder.set(e.opportunityId, [...(byOrder.get(e.opportunityId) ?? []), e])
  // Check everything first, so a mistake on one order saves nothing
  const plan: { o: Awaited<ReturnType<typeof loadOrder>>; rows: ({ productId: number; source: string } & Projection)[]; resets: number[] }[] = []
  for (const [oid, list] of byOrder) {
    const o = await loadOrder(db, user, oid)
    if (!PROJECTED.includes(o.oihStatus)) throw new ValidationError(`${o.projectName} › ${o.name}: only active or on-hold orders are projected`)
    const lines = (await buildOrders(db, [o])).get(o.id) ?? []
    const rows: (typeof plan)[number]['rows'] = []
    const resets: number[] = []
    for (const e of list) {
      const r = lines.find((x) => x.productId === e.productId)
      if (!r) throw new ValidationError(`${o.projectName} › ${o.name}: a product is not on this order`)
      if (e.action === 'reset') { resets.push(r.productId); continue }
      const v = e.action === 'confirm' ? r.auto : { nextMonthPacks: Number(e.nextMonthPacks ?? 0), cyPacks: Number(e.cyPacks), next3Packs: Number(e.next3Packs) }
      if (!v) throw new ValidationError(`${o.projectName} › ${o.name} · ${r.product}: there is no automatic projection (no execution start or duration), so enter it`)
      if (![v.nextMonthPacks, v.cyPacks, v.next3Packs].every((x) => x >= 0 && x <= 1e7)) throw new ValidationError(`${o.projectName} › ${o.name} · ${r.product}: projections must be numbers, 0 or more`)
      if (v.nextMonthPacks > v.next3Packs + 1e-9) throw new ValidationError(`${o.projectName} › ${o.name} · ${r.product}: next month can’t be more than the next 3 months`)
      if (v.cyPacks > r.balancePacks + 1e-9) throw new ValidationError(`${o.projectName} › ${o.name} · ${r.product}: this year (${v.cyPacks}) is more than the balance (${r.balancePacks} packs)`)
      if (v.next3Packs > r.balancePacks + 1e-9) throw new ValidationError(`${o.projectName} › ${o.name} · ${r.product}: the next 3 months (${v.next3Packs}) are more than the balance (${r.balancePacks} packs)`)
      if (!crossesYear && v.next3Packs > v.cyPacks + 1e-9) throw new ValidationError(`${o.projectName} › ${o.name} · ${r.product}: the next 3 months can’t be more than this year`)
      rows.push({ productId: r.productId, nextMonthPacks: v.nextMonthPacks, cyPacks: v.cyPacks, next3Packs: v.next3Packs, source: e.action === 'confirm' ? 'confirmed' : 'manual' })
    }
    plan.push({ o, rows, resets })
  }
  const month = todayIST().slice(0, 7)
  for (const { o, rows, resets } of plan) {
    // Reset removes what people saved (a value frozen at the close stays)
    if (resets.length) await db.delete(projections).where(and(eq(projections.opportunityId, o.id), eq(projections.cycle, cycle),
      inArray(projections.productId, resets), inArray(projections.source, ['manual', 'confirmed'])))
    if (rows.length) await db.insert(projections).values(rows.map((r) => ({ opportunityId: o.id, month, cycle, ...r, createdBy: user.id })))
    const parts = [
      rows.filter((r) => r.source === 'manual').length && `${rows.filter((r) => r.source === 'manual').length} entered`,
      rows.filter((r) => r.source === 'confirmed').length && `${rows.filter((r) => r.source === 'confirmed').length} confirmed`,
      resets.length && `${resets.length} back to automatic`,
    ].filter(Boolean)
    await log(db, o.projectId, user.id, `Projection for ${cycle}: ${parts.join(', ')}`, o.id)
  }
  return { saved: plan.reduce((s, p) => s + p.rows.length + p.resets.length, 0) }
}

/**
 * Changes an order's execution start and duration (owner or a manager, with a reason). Live automatic projections
 * follow at once; confirmed, typed and frozen ones stay as they are.
 */
export async function updateExecution(db: DB, user: PublicUser, id: number, input: { execStart: string; durationMonths: number; reason: string }) {
  await ensureFrozen(db) // a closed cycle keeps the numbers it had
  const o = await loadOrder(db, user, id)
  const why = String(input.reason ?? '').trim().slice(0, 500)
  if (!MONTH.test(input.execStart)) throw new ValidationError('Give the execution start month')
  const months = Number(input.durationMonths)
  if (!(months > 0 && months <= 240)) throw new ValidationError('Give the duration in months (1–240)')
  if (!why) throw new ValidationError('Give the reason for the change')
  const before = `${o.execStart || '–'}, ${o.durationMonths ?? '–'} months`
  await db.update(opportunities).set({ execStart: input.execStart, durationMonths: months }).where(eq(opportunities.id, o.id))
  await log(db, o.projectId, user.id, `Execution changed: ${before} → ${input.execStart}, ${months} months. Why: ${why}`, o.id)
  return { ok: true }
}

/** Admin: open or close the projection window by hand, or go back to the dates. */
export async function setProjectionWindow(db: DB, user: PublicUser, mode: string) {
  if (user.role !== 'admin') throw new ForbiddenError('Only an admin can open or close the projection window')
  if (!(mode in WINDOW_MODES)) throw new ValidationError('Unknown window setting')
  await db.insert(settings).values({ key: 'projection_window', value: mode }).onConflictDoUpdate({ target: settings.key, set: { value: mode } })
  return { mode }
}

/** On hold / short-closed (with a reason), back to active, or completed by hand. */
export async function setOrderStatus(db: DB, user: PublicUser, id: number, status: string, reason: string) {
  const o = await loadOrder(db, user, id)
  if (!(status in OIH_STATUSES)) throw new ValidationError('Unknown order status')
  const why = String(reason ?? '').trim().slice(0, 500)
  if ((status === 'on_hold' || status === 'short_closed') && !why) throw new ValidationError('Give the reason')
  if (status === o.oihStatus) return getOrder(db, user, o.id)
  await db.update(opportunities).set({ oihStatus: status, oihReason: why }).where(eq(opportunities.id, o.id))
  await log(db, o.projectId, user.id, `Order ${OIH_STATUSES[status as OihStatus].toLowerCase()}${why ? `: ${why}` : ''}`, o.id)
  return getOrder(db, user, o.id)
}

// ---------- OIH sheet of the Excel log ----------
const PROJECT_COLS = ['REGION', 'CLUSTER', 'STATE', 'CITY', 'SALES PERSON', 'CLIENT / ACCOUNT NAME', 'PROJECT NAME', 'PROJECT TYPE',
  'PROJECT COST (CRS)', 'PROJECT CATEGORY', 'BUSINESS SEGMENT', 'BUSINESS SUB-SEGMENT', 'CONSULTANT / ARCHITECT', 'PMC', 'PROJECT STATUS',
  'SPECIFICATION STATUS', 'MAKE LIST / MAJOR COMPETITORS', 'SALES STATUS', 'EPC / CIVIL CONTRACTOR', 'PA / APPLICATOR NAME', 'PBA / DISTRIBUTOR NAME']
export const OIH_HEADER = ['SN', 'CONV MONTH', 'CONV YEAR', ...PROJECT_COLS, 'PRODUCT SEGMENT', 'PRODUCT NAME', 'AREA OF APPLICATION', 'QTY (AREA)', 'UNIT',
  'MATERIAL QTY', 'MAT UNIT', 'MAT PRICE PER UNIT (INR)', 'TOTAL MAT VALUE (LACS)', 'YTD MAT BILLED QTY', 'YTD MAT BILLED VAL (LACS)',
  'BAL MAT QTY', 'BAL MAT VAL (LACS)', 'CURRENT YEAR PROJ MAT QTY', 'CURRENT YEAR PROJ MAT VAL (LACS)', 'NEXT 3 MONTHS PROJ QTY',
  'NEXT 3 MONTHS MAT VAL (LACS)', 'SPILL OVER MAT QTY', 'SPILL OVER MAT VAL (LACS)', 'REMARKS (IF ANY)']

/**
 * The OIH sheet, in the reporting format: one row per order and SKU (quantities in the material unit), following the
 * Projects filters. Projections are this cycle's saved ones, else the live automatic values marked "Not confirmed".
 */
export async function exportOih(db: DB, user: PublicUser, f: ProjectFilters = {}, projectCells: (projectId: number, opportunityId: number) => Promise<(string | number)[]>) {
  await ensureFrozen(db)
  const list = await listProjects(db, user, f)
  const won = await wonStatusIds(db)
  const ids = list.map((p) => p.id)
  const opps = ids.length && won.length
    ? await db.select().from(opportunities).where(and(inArray(opportunities.projectId, ids), inArray(opportunities.salesStatusId, won))).orderBy(asc(opportunities.id))
    : []
  const orders = await buildOrders(db, opps)
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const rows: (string | number)[][] = []
  const q = (packs: number, l: OrderLine) => +(packs * l.packSize).toFixed(3)
  const v = (packs: number, l: OrderLine) => +((packs * l.pricePerPack) / 1e5).toFixed(4)
  for (const o of opps) {
    const cells = await projectCells(o.projectId, o.id)
    const [mon, year] = MONTH.test(o.outcomeMonth) ? [MON[Number(o.outcomeMonth.slice(5, 7)) - 1], Number(o.outcomeMonth.slice(0, 4))] : ['', '']
    for (const l of orders.get(o.id) ?? []) {
      rows.push([0, mon, year, ...cells, l.segment, l.product, l.areas, l.areaQty, l.areaUnit, q(l.packs, l), l.unit, +l.ratePerUnit.toFixed(2),
        +l.valueL.toFixed(4), q(l.ytdPacks, l), v(l.ytdPacks, l), q(l.balancePacks, l), v(l.balancePacks, l),
        q(l.cyPacks, l), v(l.cyPacks, l), q(l.next3Packs, l), v(l.next3Packs, l), q(l.spillPacks, l), v(l.spillPacks, l),
        [o.oihStatus !== 'active' ? `${OIH_STATUSES[o.oihStatus as OihStatus] ?? o.oihStatus}${o.oihReason ? `: ${o.oihReason}` : ''}` : '',
          !userSaved(l) && l.balancePacks > 0 && PROJECTED.includes(o.oihStatus) ? 'Not confirmed' : '', o.closeRemarks].filter(Boolean).join('\n')])
    }
  }
  rows.forEach((r, i) => { r[0] = i + 1 })
  return { header: OIH_HEADER, rows }
}
