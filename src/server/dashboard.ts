import '@tanstack/react-start/server-only'
// The Dashboard sheet of the Excel log: one row per territory (grouped by cluster, with a total), in three tables —
// the open sales funnel, the order book (OIH) and the loss analysis — each as NOS (count) and VALUE (₹ lakhs), split by
// business segment (the project's) and product segment (each product line's). Follows the Projects Filters panel.
import { and, eq, inArray } from 'drizzle-orm'
import type { DB } from './db.ts'
import { applicationAreas, opportunities, productLines, products, users, type PublicUser } from './schema.ts'
import { isManager } from './access.ts'
import { listMasters } from './masters.ts'
import { listProjects, type ProjectFilters } from './projects.ts'
import { listProjections } from './oih.ts'
import { listOrg, nameAt, territoryLevel } from './org.ts'
import { getSettings } from './services.ts'
import { addMonths } from '../lib/oih.ts'
import { lineValueL, type Stage } from '../lib/masters.ts'

type Cell = { n: number; v: number }
const zero = (): Cell => ({ n: 0, v: 0 })
export interface DashboardRow { cluster: string; territory: string; people: string; cells: Cell[]; subtotal?: boolean }
export interface DashboardTable { title: string; groups: string[]; rows: DashboardRow[]; total: Cell[] }

export async function buildDashboard(db: DB, user: PublicUser, f: ProjectFilters = {}, today = new Date()): Promise<DashboardTable[]> {
  const masters = await listMasters(db)
  const m = new Map(masters.map((x) => [x.id, x]))
  const ofKind = (k: string) => masters.filter((x) => x.kind === k && x.active).sort((a, b) => a.sortOrder - b.sortOrder)
  const bsegs = ofKind('businessSegment'), psegs = ofKind('productSegment'), lossGroups = ofKind('lossGroup')
  const stage = (statusId: number) => (m.get(statusId)?.tag || 'open') as Stage
  const settings = await getSettings(db)
  const thisMonth = today.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 7) // India time
  const year = thisMonth.slice(0, 4)

  // ---------- rows: the territories of the sales structure, in tree order, with subtotals at the chosen levels;
  // then anyone owning projects who isn't on a territory ----------
  const org = await listOrg(db)
  const tLevel = territoryLevel(org)
  const people = await db.select({ id: users.id, name: users.name, cluster: users.cluster, unitId: users.unitId, active: users.active }).from(users)
  const rowOf = new Map<number, number>() // user id → row index
  const rows: { cluster: string; territory: string; people: string }[] = []
  type Layout = { row: number } | { label: string; members: number[] }
  const layout: Layout[] = []
  const walk = (unitId: number | null): number[] => {
    const out: number[] = []
    for (const u of org.units.filter((x) => (x.parentId ?? null) === unitId && x.active).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))) {
      if (u.levelId === tLevel?.id) {
        const who = people.filter((p) => p.active && p.unitId === u.id)
        for (const p of who) rowOf.set(p.id, rows.length)
        layout.push({ row: rows.length })
        out.push(rows.length)
        rows.push({ cluster: nameAt(org, u.id, org.clusterLevelId), territory: u.name, people: who.map((p) => p.name).join(', ') || 'Vacant' })
        continue
      }
      const mine = walk(u.id)
      if (mine.length && org.subtotalLevelIds.includes(u.levelId)) layout.push({ label: `${u.name} total`, members: mine })
      out.push(...mine)
    }
    return out
  }
  walk(null)

  const projects = await listProjects(db, user, { ...f, dropped: f.dropped || 'all' })
  const ownerRow = (ownerId: number) => {
    if (!rowOf.has(ownerId)) {
      const u = people.find((x) => x.id === ownerId)
      rowOf.set(ownerId, rows.length)
      layout.push({ row: rows.length })
      rows.push({ cluster: u?.cluster ?? '', territory: '(no territory)', people: u?.name ?? '' })
    }
    return rowOf.get(ownerId)!
  }
  for (const p of projects) ownerRow(p.ownerId)
  const projectOf = new Map(projects.map((p) => [p.id, p]))

  // ---------- opportunities and the value of each product segment in them ----------
  const ids = projects.map((p) => p.id)
  const opps = ids.length ? await db.select({
    id: opportunities.id, projectId: opportunities.projectId, salesStatusId: opportunities.salesStatusId, expectedConv: opportunities.expectedConv,
    specHandled: opportunities.specHandled, specStatusId: opportunities.specStatusId, outcomeMonth: opportunities.outcomeMonth, lostReasonId: opportunities.lostReasonId,
  }).from(opportunities).where(inArray(opportunities.projectId, ids)) : []
  const lines = opps.length ? await db.select({
    opportunityId: applicationAreas.opportunityId, qty: applicationAreas.qty, consumption: productLines.consumption, rate: productLines.rate,
    packSize: productLines.packSize, familyId: products.familyId,
  }).from(productLines).innerJoin(applicationAreas, eq(applicationAreas.id, productLines.applicationAreaId))
    .innerJoin(products, eq(products.id, productLines.productId)).where(and(inArray(applicationAreas.opportunityId, opps.map((o) => o.id)))) : []
  const bySegment = new Map<number, Map<number, number>>() // opportunity → product segment → ₹ L
  for (const l of lines) {
    const seg = m.get(l.familyId)?.parentId ?? 0
    const mine = bySegment.get(l.opportunityId) ?? new Map<number, number>()
    mine.set(seg, (mine.get(seg) ?? 0) + lineValueL(l.qty, l.consumption, l.rate, l.packSize))
    bySegment.set(l.opportunityId, mine)
  }
  // An opportunity without products isn't counted (as in the Excel log)
  const withProducts = (o: { id: number }) => bySegment.has(o.id)
  const valueOf = (oid: number) => [...(bySegment.get(oid)?.values() ?? [])].reduce((s, v) => s + v, 0)

  // A table: per row, one cell per column (NOS, VALUE)
  const table = (title: string, groups: string[]) => {
    const cells = rows.map(() => groups.map(zero))
    return { title, groups, cells, add: (row: number, col: number, v: number, count: number | boolean = true) => { cells[row][col].v += v; cells[row][col].n += Number(count) } }
  }
  /**
   * Counting, as in the old log: an opportunity (or order) counts once for each product segment it has — one with
   * waterproofing and flooring lines is 2 entries — so the product segments, the business segments and the total all
   * add up. Values are each segment's own.
   */
  const entries = (segValues: Map<number, number>) => Math.max(1, [...segValues.values()].filter((v) => v > 0).length)
  const addSplit = (t: ReturnType<typeof table>, row: number, projectSegment: number | null, segValues: Map<number, number>, offset = 1) => {
    const total = [...segValues.values()].reduce((s, v) => s + v, 0)
    const n = entries(segValues)
    t.add(row, 0, total, n)
    const b = bsegs.findIndex((x) => x.id === projectSegment)
    if (b >= 0) t.add(row, offset + b, total, n)
    for (const [seg, v] of segValues) {
      const i = psegs.findIndex((x) => x.id === seg)
      if (i >= 0 && v > 0) t.add(row, offset + bsegs.length + i, v)
    }
  }
  const segCols = [...bsegs.map((x) => x.name.toUpperCase()), ...psegs.map((x) => x.name.toUpperCase())]

  // ---------- 1. sales funnel (open opportunities) ----------
  const funnel = table('SALES FUNNEL (IN LACS)', ['TOTAL FUNNEL', ...segCols, '3 MTHS CONV', 'THIS MTH CONV', 'SPECIFIED FUNNEL'])
  const fx = 1 + segCols.length
  const in3 = addMonths(thisMonth, 2)
  const specified = (o: (typeof opps)[number]) => settings.specified_funnel === 'status' ? !!(o.specStatusId && m.get(o.specStatusId)?.flag) : o.specHandled
  for (const o of opps.filter((x) => stage(x.salesStatusId) === 'open' && withProducts(x))) {
    const p = projectOf.get(o.projectId)!
    const row = ownerRow(p.ownerId)
    const segs = bySegment.get(o.id) ?? new Map<number, number>()
    addSplit(funnel, row, p.businessSegmentId, segs)
    const v = valueOf(o.id), n = entries(segs)
    if (o.expectedConv && o.expectedConv <= in3) funnel.add(row, fx, v, n) // this month and the next 2 (overdue included)
    if (o.expectedConv && o.expectedConv <= thisMonth) funnel.add(row, fx + 1, v, n)
    if (specified(o)) funnel.add(row, fx + 2, v, n)
  }

  // ---------- 2. order book: active and on-hold orders, the balance, and this cycle's projections ----------
  const book = table('ORDER BOOK-OIH (IN LACS)', ['BAL ORDER BOOK', ...segCols, 'CY PROJ', '3 MTH PROJ', 'SPILL OVER'])
  const proj = await listProjections(db, user)
  for (const o of proj.orders) {
    const p = projectOf.get(o.projectId)
    if (!p) continue // outside the filters
    const row = ownerRow(p.ownerId)
    const L = (packs: number, l: (typeof o.lines)[number]) => (packs * l.pricePerPack) / 1e5
    const segValues = new Map<number, number>()
    for (const l of o.lines) {
      const seg = psegs.find((x) => x.name === l.segment)?.id ?? 0
      segValues.set(seg, (segValues.get(seg) ?? 0) + L(l.balancePacks, l))
    }
    if (![...segValues.values()].some((v) => v > 0)) continue
    addSplit(book, row, p.businessSegmentId, segValues)
    const cy = o.lines.reduce((s, l) => s + L(l.cyPacks, l), 0)
    const n3 = o.lines.reduce((s, l) => s + L(l.next3Packs, l), 0)
    const spill = o.lines.reduce((s, l) => s + L(Math.max(0, l.balancePacks - l.cyPacks), l), 0)
    const segsWith = (f: (l: (typeof o.lines)[number]) => number) => new Set(o.lines.filter((l) => f(l) > 0).map((l) => l.segment)).size
    book.add(row, fx, cy, segsWith((l) => l.cyPacks))
    book.add(row, fx + 1, n3, segsWith((l) => l.next3Packs))
    book.add(row, fx + 2, spill, segsWith((l) => l.balancePacks - l.cyPacks))
  }

  // ---------- 3. loss analysis: lost this calendar year, by the main reason's group ----------
  const loss = table('LOSS ANALYSIS (IN LACS)', ['YTD LOSS', ...segCols, ...lossGroups.map((g) => g.name.toUpperCase())])
  for (const o of opps.filter((x) => stage(x.salesStatusId) === 'lost' && withProducts(x) && x.outcomeMonth?.startsWith(year) && x.outcomeMonth <= thisMonth)) {
    const p = projectOf.get(o.projectId)!
    const row = ownerRow(p.ownerId)
    const segs = bySegment.get(o.id) ?? new Map<number, number>()
    addSplit(loss, row, p.businessSegmentId, segs)
    const g = lossGroups.findIndex((x) => x.id === m.get(o.lostReasonId ?? 0)?.parentId)
    const other = lossGroups.findIndex((x) => x.name.toLowerCase() === 'others')
    const col = g >= 0 ? g : other
    if (col >= 0) loss.add(row, fx + col, valueOf(o.id), entries(segs))
  }

  // A salesperson sees only their own row (no subtotals)
  const mine = isManager(user) ? null : new Set([rowOf.get(user.id)].filter((x): x is number => x != null))
  const sum = (cells: Cell[][], groups: string[]) => groups.map((_, c) => cells.reduce((s, r) => ({ n: s.n + r[c].n, v: s.v + r[c].v }), zero()))
  return [funnel, book, loss].map((t) => {
    const out: DashboardRow[] = []
    for (const l of layout) {
      if ('row' in l) { if (!mine || mine.has(l.row)) out.push({ ...rows[l.row], cells: t.cells[l.row] }); continue }
      if (mine) continue
      out.push({ cluster: '', territory: '', people: l.label, cells: sum(l.members.map((i) => t.cells[i]), t.groups), subtotal: true })
    }
    const counted = layout.filter((l): l is { row: number } => 'row' in l && (!mine || mine.has(l.row))).map((l) => t.cells[l.row])
    return { title: t.title, groups: t.groups, rows: out, total: sum(counted, t.groups) }
  })
}
