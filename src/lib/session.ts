import { getRouteApi } from '@tanstack/react-router'
import type { Meta } from '../server/services.ts'
import type { MasterKind } from './masters.ts'

const appRoute = getRouteApi('/_app')

// Reference data (masters, products, users, settings) loaded once by the /_app layout.
export function useMeta(): Meta {
  return appRoute.useLoaderData()
}

export function useIsManager() {
  const { user } = useMeta()
  return user.role === 'manager' || user.role === 'admin'
}

export function useIsAdmin() {
  return useMeta().user.role === 'admin'
}

export function ownerOptions(meta: Meta, keepId?: number, keepName?: string): [number, string][] {
  const opts = meta.users.filter((u) => u.active || u.id === keepId).map((u) => [u.id, u.active ? u.name : `${u.name} (inactive)`] as [number, string])
  if (keepId && !opts.some(([id]) => id === keepId)) opts.unshift([keepId, keepName ?? `User #${keepId}`])
  return opts
}

export const clustersOf = (meta: Meta) => [...new Set(meta.users.map((u) => u.cluster).filter(Boolean))].sort()

export type MasterRow = Meta['masters'][number]
export type ProductRow = Meta['products'][number]

export const mastersOf = (meta: Meta, kind: MasterKind) => meta.masters.filter((m) => m.kind === kind)

/** Dropdown options for a master: active entries, plus `keepId` even if it was deactivated since. */
export function masterOptions(meta: Meta, kind: MasterKind, keepId?: number | null, filter?: (m: MasterRow) => boolean): [number, string][] {
  return mastersOf(meta, kind)
    .filter((m) => (m.active && (!filter || filter(m))) || m.id === keepId)
    .map((m) => [m.id, m.active ? m.name : `${m.name} (inactive)`])
}

export const masterName = (meta: Meta, id: number | null | undefined) => (id ? meta.masters.find((m) => m.id === id)?.name ?? '' : '')
export const masterById = (meta: Meta, id: number | null | undefined) => (id ? meta.masters.find((m) => m.id === id) : undefined)

/** Product segment (via its family) for a product. */
export function productSegment(meta: Meta, p: ProductRow | undefined) {
  const family = p ? masterById(meta, p.familyId) : undefined
  return masterById(meta, family?.parentId)
}

/** "25 Kg BAG" */
export const packLabel = (size: number, unit: string, type?: string | null) => `${Number(size.toFixed(3))} ${unit}${type ? ` ${type}` : ''}`

/** Product names for dropdowns: "Description", or "Description (SAP code)" when another SKU has the same description. */
export function useProductLabel() {
  const meta = useMeta()
  const counts = new Map<string, number>()
  for (const p of meta.products) counts.set(p.name.toLowerCase(), (counts.get(p.name.toLowerCase()) ?? 0) + 1)
  return (p: ProductRow) => ((counts.get(p.name.toLowerCase()) ?? 0) > 1 && p.sapCode ? `${p.name} (${p.sapCode})` : p.name)
}
