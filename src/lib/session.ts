import { getRouteApi } from '@tanstack/react-router'
import type { Meta } from '../server/services.ts'

const appRoute = getRouteApi('/_app')

// Reference data (lists, users, products, settings) loaded once by the /_app layout.
export function useMeta(): Meta {
  return appRoute.useLoaderData()
}

export function useIsManager() {
  const { user } = useMeta()
  return user.role === 'manager' || user.role === 'admin'
}

export function ownerOptions(meta: Meta, keepId?: number, keepName?: string): [number, string][] {
  const opts = meta.users.filter((u) => u.active || u.id === keepId).map((u) => [u.id, u.active ? u.name : `${u.name} (inactive)`] as [number, string])
  if (keepId && !opts.some(([id]) => id === keepId)) opts.unshift([keepId, keepName ?? `User #${keepId}`])
  return opts
}

export const clustersOf = (meta: Meta) => [...new Set(meta.users.map((u) => u.cluster).filter(Boolean))].sort()
