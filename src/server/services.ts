import '@tanstack/react-start/server-only'
// Business logic. Every function takes the database and (where needed) the signed-in user,
// so it can be called from server functions in the app and directly from tests.
import { and, asc, eq, gt, lt, ne, sql } from 'drizzle-orm'
import type { DB } from './db.ts'
import { masterItems, sessions, settings, users, type PublicUser } from './schema.ts'
import { ForbiddenError, NotFoundError, ValidationError } from './errors.ts'
import { hashPassword, newToken, passwordProblem, SESSION_DAYS, tokenHash, verifyPassword } from './auth.ts'
import { seedReference } from './seed.ts'
import { listMasters, listProducts, listWeights } from './masters.ts'
import { getUser, publicUser, requireRole } from './access.ts'
import { MUST_WIN_LIMIT, ROLES, type Role } from '../lib/masters.ts'

export { isManager, isAdmin } from './access.ts'

export { NotFoundError, ForbiddenError, ValidationError, seedReference }
export * from './masters.ts'
export * from './projects.ts'
export * from './spa.ts'
export * from './oih.ts'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// ---------- reference data ----------
export async function getSettings(db: DB) {
  const rows = await db.select().from(settings)
  const out: Record<string, string> = { fy_start_month: '4', company_name: 'Sales Funnel', specified_funnel: 'handled' }
  for (const r of rows) out[r.key] = r.value
  return out
}

/** Reference data for every signed-in page: masters, products, the team, settings. */
export async function getMeta(db: DB, user: PublicUser) {
  const [masters, productRows, userRows, s, weights] = await Promise.all([
    listMasters(db),
    listProducts(db),
    db.select({ id: users.id, name: users.name, role: users.role, region: users.region, cluster: users.cluster, territory: users.territory, state: users.state, city: users.city, active: users.active })
      .from(users).orderBy(asc(users.name)),
    getSettings(db),
    listWeights(db),
  ])
  return { masters, products: productRows, users: userRows, settings: s, weights, mustWinLimit: MUST_WIN_LIMIT, user }
}
export type Meta = Awaited<ReturnType<typeof getMeta>>

// ---------- sessions ----------
export async function userCount(db: DB) {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(users)
  return n
}

export async function userForToken(db: DB, token: string | undefined): Promise<PublicUser | null> {
  if (!token) return null
  const [row] = await db.select(publicUser).from(sessions).innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, tokenHash(token)), gt(sessions.expiresAt, new Date()), eq(users.active, true)))
  return row ?? null
}

async function createSession(db: DB, userId: number) {
  const token = newToken()
  await db.insert(sessions).values({ tokenHash: tokenHash(token), userId, expiresAt: new Date(Date.now() + SESSION_DAYS * 864e5) })
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()))
  return token
}

export async function login(db: DB, email: string, password: string) {
  const [row] = await db.select({ id: users.id, passwordHash: users.passwordHash, active: users.active })
    .from(users).where(eq(sql`lower(${users.email})`, String(email || '').trim().toLowerCase()))
  if (!row || !row.active || !(await verifyPassword(String(password || ''), row.passwordHash))) {
    throw new ValidationError('Wrong email or password')
  }
  return { token: await createSession(db, row.id), user: await getUser(db, row.id) }
}

export async function logout(db: DB, token: string | undefined) {
  if (token) await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash(token)))
}

export async function setup(db: DB, input: Record<string, unknown>) {
  await seedReference(db)
  // Serialise first-run setup so two people cannot both become the first admin.
  const user = await db.transaction(async (tx) => {
    await tx.execute(sql`LOCK TABLE users IN EXCLUSIVE MODE`)
    if ((await userCount(tx as unknown as DB)) > 0) throw new ValidationError('Setup is already done. Please sign in.')
    return insertUser(tx as unknown as DB, { ...input, role: 'admin' })
  })
  return { token: await createSession(db, user.id), user }
}

export async function changePassword(db: DB, user: PublicUser, current: string, next: string, keepToken?: string) {
  const [row] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id))
  if (!(await verifyPassword(String(current || ''), row.passwordHash))) throw new ValidationError('Current password is wrong')
  const problem = passwordProblem(next)
  if (problem) throw new ValidationError(problem)
  await db.update(users).set({ passwordHash: await hashPassword(next) }).where(eq(users.id, user.id))
  await db.delete(sessions).where(and(eq(sessions.userId, user.id), keepToken ? ne(sessions.tokenHash, tokenHash(keepToken)) : undefined))
}

// ---------- users ----------
async function emailTaken(db: DB, email: string, exceptId = 0) {
  const [row] = await db.select({ id: users.id }).from(users)
    .where(and(eq(sql`lower(${users.email})`, email), ne(users.id, exceptId)))
  return !!row
}

/** A user's territory must be one in Masters → Territories (or empty); it also sets the user's cluster. */
async function territoryOf(db: DB, raw: unknown) {
  const name = String(raw ?? '').trim()
  if (!name) return { territory: '' }
  const [t] = await db.select().from(masterItems).where(and(eq(masterItems.kind, 'territory'), sql`lower(${masterItems.name}) = ${name.toLowerCase()}`))
  if (!t) throw new ValidationError('Choose a territory from Masters → Territories')
  const [c] = t.parentId ? await db.select({ name: masterItems.name }).from(masterItems).where(eq(masterItems.id, t.parentId)) : []
  return { territory: t.name, ...(c ? { cluster: c.name } : {}) }
}

async function insertUser(db: DB, input: Record<string, unknown>) {
  const name = String(input.name ?? '').trim()
  const email = String(input.email ?? '').trim().toLowerCase()
  const role = (input.role ?? 'sales') as Role
  if (!name) throw new ValidationError('Name is required')
  if (!EMAIL.test(email)) throw new ValidationError('A valid email is required')
  if (!ROLES.includes(role)) throw new ValidationError('Invalid role')
  const problem = passwordProblem(input.password)
  if (problem) throw new ValidationError(problem)
  if (await emailTaken(db, email)) throw new ValidationError('That email is already in use')
  const [u] = await db.insert(users).values({
    name, email, role, passwordHash: await hashPassword(String(input.password)),
    region: String(input.region ?? '').trim(), cluster: String(input.cluster ?? '').trim(), ...(await territoryOf(db, input.territory)),
    state: String(input.state ?? '').trim().slice(0, 80), city: String(input.city ?? '').trim().slice(0, 80),
  }).returning(publicUser)
  return u
}

export async function listUsers(db: DB, user: PublicUser) {
  requireRole(user, 'admin', 'manager')
  return db.select({ ...publicUser, createdAt: users.createdAt }).from(users).orderBy(asc(users.name))
}

export async function createUser(db: DB, user: PublicUser, input: Record<string, unknown>) {
  requireRole(user, 'admin')
  return insertUser(db, input)
}

export async function updateUser(db: DB, user: PublicUser, id: number, input: Record<string, unknown>) {
  requireRole(user, 'admin')
  const next = { ...(await getUser(db, id)) }
  for (const k of ['name', 'region', 'cluster', 'territory', 'state', 'city'] as const) if (k in input) next[k] = String(input[k] ?? '').trim().slice(0, 80)
  if ('email' in input) {
    next.email = String(input.email ?? '').trim().toLowerCase()
    if (!EMAIL.test(next.email)) throw new ValidationError('A valid email is required')
    if (await emailTaken(db, next.email, id)) throw new ValidationError('That email is already in use')
  }
  if ('role' in input) {
    if (!ROLES.includes(input.role as Role)) throw new ValidationError('Invalid role')
    next.role = input.role as Role
  }
  if ('active' in input) next.active = !!input.active
  if ('territory' in input) Object.assign(next, await territoryOf(db, input.territory))
  if (!next.name) throw new ValidationError('Name is required')
  if (id === user.id && (next.role !== 'admin' || !next.active)) throw new ValidationError('You cannot remove your own admin access')
  const password = input.password ? String(input.password) : ''
  if (password) {
    const problem = passwordProblem(password)
    if (problem) throw new ValidationError(problem)
  }
  await db.transaction(async (tx) => {
    await tx.update(users).set({
      name: next.name, email: next.email, role: next.role, region: next.region, cluster: next.cluster,
      territory: next.territory, state: next.state, city: next.city, active: next.active, ...(password ? { passwordHash: await hashPassword(password) } : {}),
    }).where(eq(users.id, id))
    if (password || !next.active) await tx.delete(sessions).where(eq(sessions.userId, id))
  })
  return getUser(db, id)
}

export async function updateSettings(db: DB, user: PublicUser, input: Record<string, unknown>) {
  requireRole(user, 'admin')
  const upsert = (key: string, value: string) =>
    db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } })
  if ('fy_start_month' in input) {
    const m = Number(input.fy_start_month)
    if (!Number.isInteger(m) || m < 1 || m > 12) throw new ValidationError('Financial year start must be a month 1-12')
    await upsert('fy_start_month', String(m))
  }
  if ('specified_funnel' in input) {
    const v = String(input.specified_funnel)
    if (!['handled', 'status'].includes(v)) throw new ValidationError('Choose what counts as the specified funnel')
    await upsert('specified_funnel', v)
  }
  if ('company_name' in input) {
    const name = String(input.company_name ?? '').trim().slice(0, 80)
    if (!name) throw new ValidationError('Workspace name is required')
    await upsert('company_name', name)
  }
  return getSettings(db)
}
