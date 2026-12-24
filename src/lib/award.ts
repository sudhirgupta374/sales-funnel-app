// Partial award: when an opportunity is won with less scope than was quoted, the rest is its "balance".
// Balance is based on area quantity (a lower rate alone leaves no balance), compared per area type and unit, so an
// area split over several rows (e.g. raft 6,000 + 4,000 m² with two applicators) adds up:
// - quoted area quantity not covered by the awarded rows is balance, with its original products;
// - a quoted product that appears on none of the awarded rows of that area type is balance over the awarded quantity.
// Balance lines keep their original consumption and rate. Increases are simply won.
import { lineValueL } from './masters.ts'

export interface OriginalArea {
  id: number; areaId: number; qty: number; unitId: number; applicatorId?: number | null
  lines: { id: number; productId: number; consumption: number; rate: number; packSize?: number }[]
}
export interface AwardedArea {
  areaId: number; qty: number; unitId: number; applicatorId?: number | null; srcAreaId?: number | null
  lines: { productId: number; consumption: number; rate: number; packSize?: number; srcLineId?: number | null }[]
}
export interface PlainArea { areaId: number; qty: number; unitId: number; applicatorId?: number | null; lines: { productId: number; consumption: number; rate: number; packSize?: number }[] }

const EPS = 1e-9

export function balanceOf(original: OriginalArea[], awarded: AwardedArea[]): PlainArea[] {
  const out: PlainArea[] = []
  const copy = (a: OriginalArea, qty: number, lines: OriginalArea['lines']): PlainArea =>
    ({ areaId: a.areaId, qty, unitId: a.unitId, applicatorId: a.applicatorId ?? null, lines: lines.map((l) => ({ productId: l.productId, consumption: l.consumption, rate: l.rate, packSize: l.packSize ?? 1 })) })
  const key = (a: { areaId: number; unitId: number }) => `${a.areaId}|${a.unitId}`
  const left = new Map<string, number>() // awarded quantity not yet matched to a quoted area, per area type
  const products = new Map<string, Set<number>>()
  for (const w of awarded) {
    left.set(key(w), (left.get(key(w)) ?? 0) + (Number.isFinite(w.qty) ? Math.max(0, w.qty) : 0))
    const set = products.get(key(w)) ?? new Set<number>()
    w.lines.forEach((l) => set.add(l.productId))
    products.set(key(w), set)
  }
  for (const oa of original) {
    if (!oa.lines.length) continue
    const k = key(oa)
    const got = Math.min(left.get(k) ?? 0, oa.qty)
    left.set(k, (left.get(k) ?? 0) - got)
    if (oa.qty - got > EPS) out.push(copy(oa, oa.qty - got, oa.lines))
    const dropped = oa.lines.filter((l) => !products.get(k)?.has(l.productId))
    if (dropped.length && got > EPS) out.push(copy(oa, got, dropped))
  }
  return out
}

export const areasValueL = (areas: { qty: number; lines: { consumption: number; rate: number; packSize?: number }[] }[]) =>
  areas.reduce((s, a) => s + a.lines.reduce((x, l) => x + lineValueL(a.qty, l.consumption, l.rate, l.packSize ?? 1), 0), 0)
