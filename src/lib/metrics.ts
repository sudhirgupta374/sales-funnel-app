// Calculations behind the DASH sheet: funnel, order book (OIH) and loss analysis. Pure functions.
import {
  OPEN_STATUSES, PRICE_REASONS, PRODUCT_SEGMENTS, SPECIFIED_STATUSES, SPEC_REASONS,
} from './lookups.ts'

const BUSINESS = ['BUILDINGS', 'INDUSTRY', 'INFRA']
const LAKH = 1e5

export const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`

export function addMonths(key: string, n: number) {
  const [y, m] = key.split('-').map(Number)
  return monthKey(new Date(y, m - 1 + n, 1))
}

// First month (YYYY-MM) of the financial year containing `today`.
export function fyStart(today: Date, startMonth: number) {
  const y = today.getMonth() + 1 >= startMonth ? today.getFullYear() : today.getFullYear() - 1
  return `${y}-${String(startMonth).padStart(2, '0')}`
}

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)
export const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d

export interface OrderQty {
  materialQty: number | null; pricePerUnit: number | null; billedQty: number | null; cyProjQty: number | null; next3ProjQty: number | null
}

// Derived values for one order-in-hand line. Quantities are material units, values are in lakhs.
export function orderValues(o: OrderQty) {
  const price = num(o.pricePerUnit)
  const qty = num(o.materialQty)
  const billed = Math.min(num(o.billedQty), qty)
  const bal = Math.max(qty - billed, 0)
  const cy = Math.min(num(o.cyProjQty), bal)
  const next3 = Math.min(num(o.next3ProjQty), bal)
  const spill = Math.max(bal - cy, 0)
  const v = (q: number) => round((q * price) / LAKH, 3)
  return {
    totalValueL: v(qty), billedValueL: v(billed), balQty: bal, balValueL: v(bal),
    cyProjValueL: v(cy), next3ValueL: v(next3), spillQty: spill, spillValueL: v(spill),
  }
}

export function lossBucket(reason: string) {
  if (PRICE_REASONS.includes(reason)) return 'ON PRICE'
  if (SPEC_REASONS.includes(reason)) return 'ON SPECS'
  return 'OTHERS'
}

export interface Cell { nos: number; value: number }
const cell = (): Cell => ({ nos: 0, value: 0 })
const add = (c: Cell, value: unknown) => { c.nos += 1; c.value += num(value) }

export interface Person { id: number; name: string; cluster: string; territory: string }
export interface DashRow { person: Person; cells: Record<string, Cell> }
export interface DashSection { columns: string[]; rows: DashRow[]; total: Record<string, Cell> }

export interface DealLike {
  ownerId: number; salesStatus: string; materialValueL: number | null; businessSegment: string; productSegment: string
  expectedConv: string; specStatus: string; projectCategory: string; probability: number | null; outcomeMonth: string
  reason1: string; reason2: string; reason3: string; wonLostAgainst: string
}

export function dashboard({ people, deals, orders, today = new Date(), fyStartMonth = 4 }: {
  people: Person[]
  deals: DealLike[]
  orders: (OrderQty & { ownerId: number; businessSegment: string; productSegment: string })[]
  today?: Date
  fyStartMonth?: number
}) {
  const thisMonth = monthKey(today)
  const in3 = addMonths(thisMonth, 2)
  const fy = fyStart(today, fyStartMonth)

  const funnelCols = ['TOTAL', ...BUSINESS, ...PRODUCT_SEGMENTS, '3 MTHS CONV', 'THIS MTH CONV', 'SPECIFIED']
  const oihCols = ['BAL ORDER BOOK', ...BUSINESS, ...PRODUCT_SEGMENTS, 'CY PROJ', '3 MTH PROJ', 'SPILL OVER']
  const lossCols = ['YTD LOSS', ...BUSINESS, ...PRODUCT_SEGMENTS, 'ON PRICE', 'ON SPECS', 'OTHERS']

  const blank = (cols: string[]) => Object.fromEntries(cols.map((c) => [c, cell()])) as Record<string, Cell>
  const funnel = new Map<number, Record<string, Cell>>()
  const oih = new Map<number, Record<string, Cell>>()
  const loss = new Map<number, Record<string, Cell>>()
  const rowFor = (map: Map<number, Record<string, Cell>>, cols: string[], id: number) => {
    if (!map.has(id)) map.set(id, blank(cols))
    return map.get(id)!
  }

  const categories = new Map<string, Cell>()
  const stages = new Map<string, Cell>()
  const pipelineByMonth = new Map<string, { value: number; weighted: number }>()
  const overdue = cell()

  for (const d of deals) {
    const v = num(d.materialValueL)
    if (OPEN_STATUSES.includes(d.salesStatus)) {
      const r = rowFor(funnel, funnelCols, d.ownerId)
      add(r.TOTAL, v)
      if (r[d.businessSegment]) add(r[d.businessSegment], v)
      if (r[d.productSegment]) add(r[d.productSegment], v)
      if (d.expectedConv && d.expectedConv >= thisMonth && d.expectedConv <= in3) add(r['3 MTHS CONV'], v)
      if (d.expectedConv === thisMonth) add(r['THIS MTH CONV'], v)
      if (SPECIFIED_STATUSES.includes(d.specStatus)) add(r.SPECIFIED, v)
      if (d.expectedConv && d.expectedConv < thisMonth) add(overdue, v)

      const cat = d.projectCategory || 'UNSPECIFIED'
      if (!categories.has(cat)) categories.set(cat, cell())
      add(categories.get(cat)!, v)
      if (d.expectedConv && d.expectedConv >= thisMonth && d.expectedConv <= addMonths(thisMonth, 11)) {
        const m = pipelineByMonth.get(d.expectedConv) ?? { value: 0, weighted: 0 }
        m.value += v
        m.weighted += v * num(d.probability)
        pipelineByMonth.set(d.expectedConv, m)
      }
    }
    if (!stages.has(d.salesStatus)) stages.set(d.salesStatus, cell())
    add(stages.get(d.salesStatus)!, v)

    if (d.salesStatus === 'LOST' && (d.outcomeMonth || '') >= fy) {
      const r = rowFor(loss, lossCols, d.ownerId)
      add(r['YTD LOSS'], v)
      if (r[d.businessSegment]) add(r[d.businessSegment], v)
      if (r[d.productSegment]) add(r[d.productSegment], v)
      add(r[lossBucket(d.reason1)], v)
    }
  }

  for (const o of orders) {
    const ov = orderValues(o)
    if (ov.balQty <= 0) continue
    const r = rowFor(oih, oihCols, o.ownerId)
    add(r['BAL ORDER BOOK'], ov.balValueL)
    if (r[o.businessSegment]) add(r[o.businessSegment], ov.balValueL)
    if (r[o.productSegment]) add(r[o.productSegment], ov.balValueL)
    if (ov.cyProjValueL > 0) add(r['CY PROJ'], ov.cyProjValueL)
    if (ov.next3ValueL > 0) add(r['3 MTH PROJ'], ov.next3ValueL)
    if (ov.spillValueL > 0) add(r['SPILL OVER'], ov.spillValueL)
  }

  const roundCells = (cells: Record<string, Cell>) => {
    for (const c of Object.values(cells)) c.value = round(c.value)
    return cells
  }
  const build = (map: Map<number, Record<string, Cell>>, cols: string[]): DashSection => {
    const byId = new Map(people.map((p) => [p.id, p]))
    const ids = new Set([...people.map((p) => p.id), ...map.keys()])
    const rows = [...ids].map((id) => ({
      person: byId.get(id) ?? { id, name: 'Unknown', cluster: '', territory: '' },
      cells: roundCells(map.get(id) ?? blank(cols)),
    })).sort((a, b) => (a.person.cluster + a.person.territory + a.person.name).localeCompare(b.person.cluster + b.person.territory + b.person.name))
    const total = blank(cols)
    for (const r of rows) for (const c of cols) { total[c].nos += r.cells[c].nos; total[c].value += r.cells[c].value }
    return { columns: cols, rows, total: roundCells(total) }
  }

  const months = Array.from({ length: 12 }, (_, i) => {
    const k = addMonths(thisMonth, i)
    const m = pipelineByMonth.get(k) ?? { value: 0, weighted: 0 }
    return { month: k, value: round(m.value), weighted: round(m.weighted) }
  })

  return {
    asOf: thisMonth,
    fyStart: fy,
    funnel: build(funnel, funnelCols),
    oih: build(oih, oihCols),
    loss: build(loss, lossCols),
    categories: [...categories].map(([category, c]) => ({ category, nos: c.nos, value: round(c.value) })),
    stages: [...stages].map(([status, c]) => ({ status, nos: c.nos, value: round(c.value) })),
    pipelineByMonth: months,
    overdue: { nos: overdue.nos, value: round(overdue.value) },
  }
}

export type Dashboard = ReturnType<typeof dashboard>

// Win-loss analysis for closed deals since `fromMonth`.
export function winLoss(deals: DealLike[], fromMonth: string) {
  const closed = deals.filter((d) => (d.salesStatus === 'WON' || d.salesStatus === 'LOST') && (d.outcomeMonth || '') >= fromMonth)
  const sum = (arr: DealLike[]) => round(arr.reduce((s, d) => s + num(d.materialValueL), 0))
  const won = closed.filter((d) => d.salesStatus === 'WON')
  const lost = closed.filter((d) => d.salesStatus === 'LOST')
  const tally = (arr: DealLike[], key: (d: DealLike) => string[]) => {
    const m = new Map<string, Cell>()
    for (const d of arr) {
      for (const k of key(d).filter((x) => x && x !== 'NA')) {
        const c = m.get(k) ?? cell()
        add(c, d.materialValueL)
        m.set(k, c)
      }
    }
    return [...m].map(([name, c]) => ({ name, nos: c.nos, value: round(c.value) })).sort((a, b) => b.value - a.value)
  }
  return {
    from: fromMonth,
    won: { nos: won.length, value: sum(won) },
    lost: { nos: lost.length, value: sum(lost) },
    winRateByCount: closed.length ? round(won.length / closed.length, 3) : null,
    winRateByValue: sum(closed) ? round(sum(won) / sum(closed), 3) : null,
    lossReasons: tally(lost, (d) => [d.reason1]),
    lossReasonsAll: tally(lost, (d) => [d.reason1, d.reason2, d.reason3]),
    winReasons: tally(won, (d) => [d.reason1]),
    lossBuckets: tally(lost, (d) => [lossBucket(d.reason1)]),
    lostAgainst: tally(lost, (d) => (d.wonLostAgainst || '').split(',').map((s) => s.trim())),
  }
}
