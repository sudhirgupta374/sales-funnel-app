import '@tanstack/react-start/server-only'
// The sales structure: levels (Country › Zone › Region › Sub-region › Cluster › Sub-cluster › Territory by default) and the
// entries under each, shaped by admins from Masters → Sales structure. A person is placed on one entry (usually a
// territory); their region, cluster and territory names follow from it, and are kept on the user so reports, the SPA and
// the must-win list (per cluster) read them directly. Which level feeds "region" and "cluster" is a setting.
import { asc, eq, inArray } from 'drizzle-orm'
import type { DB } from './db.ts'
import { orgLevels, orgUnits, settings, users, type PublicUser } from './schema.ts'
import { NotFoundError, ValidationError } from './errors.ts'
import { requireRole } from './access.ts'

export const ORG_SETTINGS = { region: 'org_region_level', cluster: 'org_cluster_level', subtotals: 'org_subtotal_levels' } as const

export async function listOrg(db: DB) {
  const [levels, units, rows] = await Promise.all([
    db.select().from(orgLevels).orderBy(asc(orgLevels.sortOrder), asc(orgLevels.id)),
    db.select().from(orgUnits).orderBy(asc(orgUnits.sortOrder), asc(orgUnits.name)),
    db.select().from(settings).where(inArray(settings.key, Object.values(ORG_SETTINGS))),
  ])
  const get = (k: string) => rows.find((r) => r.key === k)?.value ?? ''
  const id = (k: string) => (Number(get(k)) || null)
  return {
    levels, units,
    regionLevelId: id(ORG_SETTINGS.region), clusterLevelId: id(ORG_SETTINGS.cluster),
    subtotalLevelIds: get(ORG_SETTINGS.subtotals).split(',').map(Number).filter(Boolean),
  }
}
export type Org = Awaited<ReturnType<typeof listOrg>>

/** The lowest level: territories, the entries salespeople are given. */
export const territoryLevel = (org: Org) => org.levels[org.levels.length - 1] ?? null
const rank = (org: Org, levelId: number) => org.levels.findIndex((l) => l.id === levelId)

/** An entry and everything above it, top first. */
export function chainOf(org: Org, unitId: number | null | undefined) {
  const out: Org['units'] = []
  let u = org.units.find((x) => x.id === unitId)
  for (let guard = 0; u && guard < 50; guard++) {
    out.unshift(u)
    u = org.units.find((x) => x.id === u!.parentId)
  }
  return out
}
/** The name at one level above (or at) an entry, e.g. its cluster. */
export const nameAt = (org: Org, unitId: number | null | undefined, levelId: number | null) =>
  levelId ? chainOf(org, unitId).find((u) => u.levelId === levelId)?.name ?? '' : ''
/** "CS_Navi Mumbai · Mumbai 1 › Mumbai" — an entry with its parents, for dropdowns. */
export const pathLabel = (org: Org, unitId: number) => {
  const c = chainOf(org, unitId)
  const me = c.pop()
  return me ? `${me.name}${c.length ? ` · ${c.slice(-3).reverse().map((x) => x.name).join(' › ')}` : ''}` : ''
}

/** Writes every placed person's region, cluster and territory names from the structure (after any change to it). */
export async function syncUsers(db: DB) {
  const org = await listOrg(db)
  const people = await db.select({ id: users.id, unitId: users.unitId, region: users.region, cluster: users.cluster, territory: users.territory }).from(users)
  const tLevel = territoryLevel(org)
  for (const u of people.filter((x) => x.unitId)) {
    const unit = org.units.find((x) => x.id === u.unitId)
    if (!unit) continue
    const next = {
      region: nameAt(org, u.unitId, org.regionLevelId), cluster: nameAt(org, u.unitId, org.clusterLevelId),
      territory: unit.levelId === tLevel?.id ? unit.name : '',
    }
    if (next.region !== u.region || next.cluster !== u.cluster || next.territory !== u.territory) await db.update(users).set(next).where(eq(users.id, u.id))
  }
}

// ---------- admin changes ----------
function checkName(raw: unknown, what: string) {
  const name = String(raw ?? '').trim().slice(0, 80)
  if (!name) throw new ValidationError(`Give the ${what} a name`)
  return name
}

export async function saveOrgLevel(db: DB, user: PublicUser, id: number | null, input: { name: unknown; position?: number }) {
  requireRole(user, 'admin')
  const org = await listOrg(db)
  const name = checkName(input.name, 'level')
  if (org.levels.some((l) => l.id !== id && l.name.toLowerCase() === name.toLowerCase())) throw new ValidationError(`“${name}” is already a level`)
  if (id == null) {
    // A new level goes where asked (default: just above the territory level); the order is renumbered
    const at = Math.max(0, Math.min(org.levels.length, input.position ?? org.levels.length - 1))
    const [row] = await db.insert(orgLevels).values({ name, sortOrder: 0 }).returning()
    const order = [...org.levels.map((l) => l.id)]
    order.splice(at, 0, row.id)
    for (const [i, lid] of order.entries()) await db.update(orgLevels).set({ sortOrder: i + 1 }).where(eq(orgLevels.id, lid))
    return row
  }
  if (!org.levels.some((l) => l.id === id)) throw new NotFoundError('Level not found')
  await db.update(orgLevels).set({ name }).where(eq(orgLevels.id, id))
}

/** Moves a level up or down; refused if an entry would end up above its parent. The lowest level stays the territory. */
export async function moveOrgLevel(db: DB, user: PublicUser, id: number, dir: -1 | 1) {
  requireRole(user, 'admin')
  const org = await listOrg(db)
  const i = org.levels.findIndex((l) => l.id === id)
  const j = i + dir
  if (i < 0) throw new NotFoundError('Level not found')
  if (j < 0 || j >= org.levels.length) return
  const order = org.levels.map((l) => l.id)
  ;[order[i], order[j]] = [order[j], order[i]]
  const pos = (lid: number) => order.indexOf(lid)
  for (const u of org.units.filter((x) => x.parentId)) {
    const p = org.units.find((x) => x.id === u.parentId)
    if (p && pos(p.levelId) >= pos(u.levelId)) throw new ValidationError(`“${u.name}” sits under “${p.name}”, so ${org.levels[i].name} can’t move past ${org.levels[j].name}`)
  }
  for (const [k, lid] of order.entries()) await db.update(orgLevels).set({ sortOrder: k + 1 }).where(eq(orgLevels.id, lid))
  await syncUsers(db)
}

export async function deleteOrgLevel(db: DB, user: PublicUser, id: number) {
  requireRole(user, 'admin')
  const org = await listOrg(db)
  const level = org.levels.find((l) => l.id === id)
  if (!level) throw new NotFoundError('Level not found')
  if (org.units.some((u) => u.levelId === id)) throw new ValidationError(`${level.name} still has entries: move or remove them first`)
  if (org.levels.length <= 1) throw new ValidationError('The structure needs at least one level')
  await db.delete(orgLevels).where(eq(orgLevels.id, id))
  for (const [k, v] of Object.entries(ORG_SETTINGS)) {
    if (k === 'subtotals') continue
    if (Number((await db.select().from(settings).where(eq(settings.key, v)))[0]?.value) === id) await db.delete(settings).where(eq(settings.key, v))
  }
  await syncUsers(db)
}

/** Adds or changes an entry: its name, level and parent (a parent must be on a higher level). Moving it moves everything under it. */
export async function saveOrgUnit(db: DB, user: PublicUser, id: number | null, input: { name: unknown; levelId: number; parentId: number | null }) {
  requireRole(user, 'admin')
  const org = await listOrg(db)
  const name = checkName(input.name, 'entry')
  const level = org.levels.find((l) => l.id === input.levelId)
  if (!level) throw new ValidationError('Choose the level')
  const parent = input.parentId ? org.units.find((u) => u.id === input.parentId) : null
  if (input.parentId && !parent) throw new ValidationError('The parent is not valid')
  if (parent && rank(org, parent.levelId) >= rank(org, level.id)) throw new ValidationError(`“${parent.name}” is not on a higher level than ${level.name}`)
  if (!parent && rank(org, level.id) > 0) throw new ValidationError(`Choose what this ${level.name.toLowerCase()} sits under`)
  if (id != null) {
    const me = org.units.find((u) => u.id === id)
    if (!me) throw new NotFoundError('Entry not found')
    if (parent && chainOf(org, parent.id).some((u) => u.id === id)) throw new ValidationError('An entry can’t sit under itself or one of its own entries')
    for (const child of org.units.filter((u) => u.parentId === id)) {
      if (rank(org, child.levelId) <= rank(org, level.id)) throw new ValidationError(`“${child.name}” sits under it, so it can’t be moved to ${level.name}`)
    }
  }
  if (org.units.some((u) => u.id !== id && u.parentId === (parent?.id ?? null) && u.name.toLowerCase() === name.toLowerCase()))
    throw new ValidationError(`“${name}” is already there`)
  let row
  if (id == null) {
    [row] = await db.insert(orgUnits).values({ name, levelId: level.id, parentId: parent?.id ?? null, sortOrder: org.units.length + 1 }).returning()
  } else {
    [row] = await db.update(orgUnits).set({ name, levelId: level.id, parentId: parent?.id ?? null }).where(eq(orgUnits.id, id)).returning()
  }
  await syncUsers(db)
  return row
}

export async function setOrgUnitActive(db: DB, user: PublicUser, id: number, active: boolean) {
  requireRole(user, 'admin')
  const [u] = await db.select().from(orgUnits).where(eq(orgUnits.id, id))
  if (!u) throw new NotFoundError('Entry not found')
  if (!active) {
    const [placed] = await db.select({ id: users.id }).from(users).where(eq(users.unitId, id)).limit(1)
    if (placed) throw new ValidationError(`Someone is placed on “${u.name}”: move them first (Team & settings)`)
  }
  await db.update(orgUnits).set({ active }).where(eq(orgUnits.id, id))
}

export async function saveOrgSettings(db: DB, user: PublicUser, input: { regionLevelId?: number | null; clusterLevelId?: number | null; subtotalLevelIds?: number[] }) {
  requireRole(user, 'admin')
  const org = await listOrg(db)
  const valid = (lid: number | null | undefined) => lid == null || org.levels.some((l) => l.id === lid)
  if (!valid(input.regionLevelId) || !valid(input.clusterLevelId) || !(input.subtotalLevelIds ?? []).every(valid)) throw new ValidationError('A level is not valid')
  const upsert = (key: string, value: string) => db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } })
  if ('regionLevelId' in input) await upsert(ORG_SETTINGS.region, String(input.regionLevelId ?? ''))
  if ('clusterLevelId' in input) await upsert(ORG_SETTINGS.cluster, String(input.clusterLevelId ?? ''))
  if ('subtotalLevelIds' in input) await upsert(ORG_SETTINGS.subtotals, (input.subtotalLevelIds ?? []).join(','))
  await syncUsers(db)
}

/** A person's place: any active entry (salespeople usually a territory), or none. */
export async function placeOf(db: DB, raw: unknown) {
  if (raw === undefined) return undefined
  const id = Number(raw) || null
  if (!id) return { unitId: null }
  const [u] = await db.select().from(orgUnits).where(eq(orgUnits.id, id))
  if (!u || !u.active) throw new ValidationError('Choose a place in Masters → Sales structure')
  return { unitId: id }
}
