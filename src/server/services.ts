import '@tanstack/react-start/server-only'
// Business logic. Every function takes the database and (where needed) the signed-in user,
// so it can be called from server functions in the app and directly from tests.
import { and, asc, desc, eq, getTableColumns, gt, ilike, inArray, lt, ne, or, sql, type SQL } from 'drizzle-orm'
import type { DB } from './db.ts'
import {
  accounts, channelPartners, dealActivity, deals, orders, products, sessions, settings, users,
  type Account, type ChannelPartner, type Deal, type PublicUser,
} from './schema.ts'
import { clean, ValidationError } from './fields.ts'
import { hashPassword, newToken, passwordProblem, SESSION_DAYS, tokenHash, verifyPassword } from './auth.ts'
import { BUSINESS_SEGMENTS, FAMILY_SEGMENT, LISTS, MUST_WIN_LIMIT, OPEN_STATUSES, ROLES, type Role } from '../lib/lookups.ts'
import * as metrics from '../lib/metrics.ts'
import productCatalogue from './products.json' with { type: 'json' }

export class NotFoundError extends Error { status = 404 }
export class ForbiddenError extends Error { status = 403 }

const publicUser = {
  id: users.id, name: users.name, email: users.email, role: users.role, region: users.region,
  cluster: users.cluster, territory: users.territory, active: users.active,
}
const isManager = (u: PublicUser) => u.role === 'manager' || u.role === 'admin'
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// ---------- reference data ----------
export async function seedReference(db: DB) {
  await db.insert(settings).values([
    { key: 'fy_start_month', value: '4' },
    { key: 'company_name', value: 'Sales Funnel' },
  ]).onConflictDoNothing()
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(products)
  if (n === 0) {
    const rows = (productCatalogue as { name: string; family: string; category: string }[])
    for (let i = 0; i < rows.length; i += 100) await db.insert(products).values(rows.slice(i, i + 100)).onConflictDoNothing()
  }
}

export async function getSettings(db: DB) {
  const rows = await db.select().from(settings)
  const out: Record<string, string> = { fy_start_month: '4', company_name: 'Sales Funnel' }
  for (const r of rows) out[r.key] = r.value
  return out
}

export async function getMeta(db: DB, user: PublicUser) {
  const [productRows, userRows, s] = await Promise.all([
    db.select().from(products).orderBy(asc(products.family), asc(products.name)),
    db.select({ id: users.id, name: users.name, role: users.role, region: users.region, cluster: users.cluster, territory: users.territory, active: users.active })
      .from(users).orderBy(asc(users.name)),
    getSettings(db),
  ])
  return {
    lists: LISTS, businessSegments: BUSINESS_SEGMENTS, familySegment: FAMILY_SEGMENT,
    products: productRows, users: userRows, settings: s, mustWinLimit: MUST_WIN_LIMIT, user,
  }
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
async function getUser(db: DB, id: number): Promise<PublicUser> {
  const [u] = await db.select(publicUser).from(users).where(eq(users.id, id))
  if (!u) throw new NotFoundError('User not found')
  return u
}

async function emailTaken(db: DB, email: string, exceptId = 0) {
  const [row] = await db.select({ id: users.id }).from(users)
    .where(and(eq(sql`lower(${users.email})`, email), ne(users.id, exceptId)))
  return !!row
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
    region: String(input.region ?? '').trim(), cluster: String(input.cluster ?? '').trim(), territory: String(input.territory ?? '').trim(),
  }).returning(publicUser)
  return u
}

const requireRole = (user: PublicUser, ...roles: Role[]) => {
  if (!roles.includes(user.role)) throw new ForbiddenError('Not allowed')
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
  for (const k of ['name', 'region', 'cluster', 'territory'] as const) if (k in input) next[k] = String(input[k] ?? '').trim()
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
      territory: next.territory, active: next.active, ...(password ? { passwordHash: await hashPassword(password) } : {}),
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
  if ('company_name' in input) {
    const name = String(input.company_name ?? '').trim().slice(0, 80)
    if (!name) throw new ValidationError('Workspace name is required')
    await upsert('company_name', name)
  }
  return getSettings(db)
}

export async function addProduct(db: DB, user: PublicUser, input: Record<string, unknown>) {
  requireRole(user, 'admin')
  const name = String(input.name ?? '').trim()
  if (!name) throw new ValidationError('Product name is required')
  const [p] = await db.insert(products).values({ name, family: String(input.family ?? '').trim(), category: String(input.category ?? '').trim() })
    .onConflictDoNothing().returning()
  if (!p) throw new ValidationError('That product already exists')
  return p
}

export async function setProductActive(db: DB, user: PublicUser, id: number, active: boolean) {
  requireRole(user, 'admin')
  const [p] = await db.update(products).set({ active }).where(eq(products.id, id)).returning()
  if (!p) throw new NotFoundError('Product not found')
  return p
}

// ---------- deals ----------
const dealCols = {
  ...getTableColumns(deals), ownerName: users.name, ownerCluster: users.cluster, ownerTerritory: users.territory,
}
export type DealRow = Deal & { ownerName: string; ownerCluster: string; ownerTerritory: string }

// Salespeople see their own deals; managers and admins see everyone's.
const scope = (user: PublicUser): SQL | undefined => (isManager(user) ? undefined : eq(deals.ownerId, user.id))

export interface DealFilters {
  q?: string; status?: string; segment?: string; productSegment?: string; spec?: string; category?: string
  owner?: number; cluster?: string; account?: number; mustWin?: boolean; convFrom?: string; convTo?: string
}

export async function listDeals(db: DB, user: PublicUser, f: DealFilters = {}): Promise<DealRow[]> {
  const where: (SQL | undefined)[] = [scope(user)]
  if (f.status === 'open') where.push(inArray(deals.salesStatus, OPEN_STATUSES))
  else if (f.status === 'closed') where.push(inArray(deals.salesStatus, ['WON', 'LOST']))
  else if (f.status) where.push(eq(deals.salesStatus, f.status))
  if (f.segment) where.push(eq(deals.businessSegment, f.segment))
  if (f.productSegment) where.push(eq(deals.productSegment, f.productSegment))
  if (f.spec) where.push(eq(deals.specStatus, f.spec))
  if (f.category) where.push(eq(deals.projectCategory, f.category))
  if (f.owner && isManager(user)) where.push(eq(deals.ownerId, f.owner))
  if (f.cluster && isManager(user)) where.push(eq(users.cluster, f.cluster))
  if (f.account) where.push(eq(deals.accountId, f.account))
  if (f.mustWin) where.push(eq(deals.mustWin, true))
  if (f.convFrom) where.push(and(ne(deals.expectedConv, ''), sql`${deals.expectedConv} >= ${f.convFrom}`))
  if (f.convTo) where.push(and(ne(deals.expectedConv, ''), sql`${deals.expectedConv} <= ${f.convTo}`))
  if (f.q) {
    const like = `%${f.q.replace(/[%_\\]/g, (c) => '\\' + c)}%`
    where.push(or(...[deals.projectName, deals.clientName, deals.productName, deals.consultant, deals.epcContractor, deals.city].map((c) => ilike(c, like))))
  }
  return db.select(dealCols).from(deals).innerJoin(users, eq(users.id, deals.ownerId))
    .where(and(...where)).orderBy(desc(deals.updatedAt), desc(deals.id))
}

async function loadDeal(db: DB, user: PublicUser, id: number): Promise<DealRow> {
  const [d] = await db.select(dealCols).from(deals).innerJoin(users, eq(users.id, deals.ownerId))
    .where(and(eq(deals.id, Number(id)), scope(user)))
  if (!d) throw new NotFoundError('Deal not found')
  return d
}

export async function getDeal(db: DB, user: PublicUser, id: number) {
  const deal = await loadDeal(db, user, id)
  const [activity, orderRows, account] = await Promise.all([
    db.select({ id: dealActivity.id, at: dealActivity.at, note: dealActivity.note, userName: users.name })
      .from(dealActivity).leftJoin(users, eq(users.id, dealActivity.userId))
      .where(eq(dealActivity.dealId, deal.id)).orderBy(desc(dealActivity.at), desc(dealActivity.id)),
    db.select().from(orders).where(eq(orders.dealId, deal.id)).orderBy(asc(orders.id)),
    deal.accountId ? db.select({ id: accounts.id, name: accounts.name }).from(accounts).where(eq(accounts.id, deal.accountId)) : Promise.resolve([]),
  ])
  return { ...deal, activity, orders: orderRows.map((o) => ({ ...o, ...metrics.orderValues(o) })), account: account[0] ?? null }
}

async function resolveOwner(db: DB, user: PublicUser, requested: unknown, fallback: number) {
  if (requested == null || requested === '' || !isManager(user)) return fallback
  const [u] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, Number(requested)), eq(users.active, true)))
  if (!u) throw new ValidationError('Owner must be an active user')
  return u.id
}

const log = (db: DB, dealId: number, userId: number, note: string) => db.insert(dealActivity).values({ dealId, userId, note })

// Business rules shared by create and update. `merged` is the deal as it will be saved; may adjust mustWin.
async function checkDeal(db: DB, merged: Record<string, any>, previous: DealRow | null) {
  if (merged.probability != null && (merged.probability < 0 || merged.probability > 1)) {
    throw new ValidationError('Winning probability must be between 0 and 1')
  }
  if (merged.subSegment && merged.businessSegment && !(BUSINESS_SEGMENTS[merged.businessSegment] ?? []).includes(merged.subSegment)) {
    throw new ValidationError('Sub-segment does not belong to the business segment')
  }
  if (merged.accountId != null) {
    const [a] = await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, merged.accountId))
    if (!a) throw new ValidationError('Linked account does not exist')
  }
  if (merged.salesStatus === 'LOST' && !merged.reason1) throw new ValidationError('Give the main reason for the loss')
  if (merged.mustWin && !OPEN_STATUSES.includes(merged.salesStatus)) merged.mustWin = false
  if (merged.mustWin && !previous?.mustWin) {
    const owner = await getUser(db, merged.ownerId)
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(deals).innerJoin(users, eq(users.id, deals.ownerId))
      .where(and(eq(deals.mustWin, true), eq(users.cluster, owner.cluster), ne(deals.id, previous?.id ?? 0)))
    if (n >= MUST_WIN_LIMIT) throw new ValidationError(`The ${owner.cluster || 'cluster'} must-win list already has ${MUST_WIN_LIMIT} projects`)
  }
}

export async function createDeal(db: DB, user: PublicUser, input: Record<string, unknown>, today = new Date()) {
  const data: Record<string, any> = clean('deals', input)
  data.ownerId = await resolveOwner(db, user, input.ownerId, user.id)
  data.salesStatus = data.salesStatus || 'IN-PROCESS'
  if (['WON', 'LOST'].includes(data.salesStatus) && !data.outcomeMonth) data.outcomeMonth = metrics.monthKey(today)
  await checkDeal(db, data, null)
  const id = await db.transaction(async (tx) => {
    const [d] = await tx.insert(deals).values(data as typeof deals.$inferInsert).returning({ id: deals.id })
    await log(tx as unknown as DB, d.id, user.id, `Deal created (${data.salesStatus})`)
    return d.id
  })
  return loadDeal(db, user, id)
}

export async function updateDeal(db: DB, user: PublicUser, id: number, input: Record<string, unknown>, today = new Date()) {
  const prev = await loadDeal(db, user, id)
  const data: Record<string, any> = clean('deals', input, { partial: true })
  if ('ownerId' in input) data.ownerId = await resolveOwner(db, user, input.ownerId, prev.ownerId)
  const merged: Record<string, any> = { ...prev, ...data }
  const statusChanged = data.salesStatus && data.salesStatus !== prev.salesStatus
  if (statusChanged && ['WON', 'LOST'].includes(data.salesStatus) && !merged.outcomeMonth) {
    merged.outcomeMonth = data.outcomeMonth = metrics.monthKey(today)
  }
  await checkDeal(db, merged, prev)
  if (merged.mustWin !== prev.mustWin) data.mustWin = merged.mustWin
  await db.transaction(async (tx) => {
    const t = tx as unknown as DB
    await t.update(deals).set({ ...data, updatedAt: new Date() }).where(eq(deals.id, prev.id))
    if (statusChanged) await log(t, prev.id, user.id, `Status changed ${prev.salesStatus} → ${data.salesStatus}`)
    if (data.ownerId && data.ownerId !== prev.ownerId) {
      await log(t, prev.id, user.id, `Owner changed ${prev.ownerName} → ${(await getUser(t, data.ownerId)).name}`)
    }
    if ('mustWin' in data && data.mustWin !== prev.mustWin) {
      await log(t, prev.id, user.id, data.mustWin ? 'Added to must-win list' : 'Removed from must-win list')
    }
  })
  return loadDeal(db, user, prev.id)
}

export async function deleteDeal(db: DB, user: PublicUser, id: number) {
  const d = await loadDeal(db, user, id)
  await db.delete(deals).where(eq(deals.id, d.id))
}

export async function addNote(db: DB, user: PublicUser, id: number, note: string) {
  const d = await loadDeal(db, user, id)
  const text = String(note ?? '').trim()
  if (!text) throw new ValidationError('Write a note first')
  if (text.length > 2000) throw new ValidationError('Note is too long')
  await log(db, d.id, user.id, text)
}

// ---------- orders in hand (OIH) ----------
export async function listOrders(db: DB, user: PublicUser, orderId?: number) {
  const rows = await db.select({
    ...getTableColumns(orders), projectName: deals.projectName, clientName: deals.clientName,
    businessSegment: deals.businessSegment, subSegment: deals.subSegment, productSegment: deals.productSegment,
    specStatus: deals.specStatus, convMonth: deals.outcomeMonth, ownerId: deals.ownerId, ownerName: users.name, ownerCluster: users.cluster,
  }).from(orders).innerJoin(deals, eq(deals.id, orders.dealId)).innerJoin(users, eq(users.id, deals.ownerId))
    .where(and(scope(user), orderId ? eq(orders.id, orderId) : undefined))
    .orderBy(desc(deals.outcomeMonth), desc(orders.id))
  return rows.map((o) => ({ ...o, ...metrics.orderValues(o) }))
}
export type OrderRow = Awaited<ReturnType<typeof listOrders>>[number]

async function loadOrder(db: DB, user: PublicUser, id: number) {
  const [o] = await listOrders(db, user, Number(id))
  if (!o) throw new NotFoundError('Order not found')
  return o
}

const checkOrder = (o: { billedQty: number | null; materialQty: number | null }) => {
  if ((o.billedQty ?? 0) > (o.materialQty ?? 0)) throw new ValidationError('Billed quantity cannot exceed the order quantity')
}

export async function createOrder(db: DB, user: PublicUser, input: Record<string, unknown>) {
  const deal = await loadDeal(db, user, Number(input.dealId))
  if (deal.salesStatus !== 'WON') throw new ValidationError('Orders can only be added to won deals')
  const data: Record<string, any> = clean('orders', input)
  data.productName = data.productName || deal.productName
  for (const k of ['materialQty', 'pricePerUnit', 'billedQty', 'cyProjQty', 'next3ProjQty']) data[k] = data[k] ?? 0
  checkOrder(data as any)
  const [o] = await db.insert(orders).values({ ...data, dealId: deal.id } as typeof orders.$inferInsert).returning({ id: orders.id })
  await log(db, deal.id, user.id, `Order added: ${data.productName || 'material'}`)
  return loadOrder(db, user, o.id)
}

export async function updateOrder(db: DB, user: PublicUser, id: number, input: Record<string, unknown>) {
  const prev = await loadOrder(db, user, id)
  const data: Record<string, any> = clean('orders', input, { partial: true })
  for (const k of Object.keys(data)) if (data[k] === null) data[k] = 0
  checkOrder({ ...prev, ...data })
  await db.update(orders).set({ ...data, updatedAt: new Date() }).where(eq(orders.id, prev.id))
  return loadOrder(db, user, prev.id)
}

export async function deleteOrder(db: DB, user: PublicUser, id: number) {
  const o = await loadOrder(db, user, id)
  await db.delete(orders).where(eq(orders.id, o.id))
}

// ---------- accounts & channel partners (shared across the team) ----------
const directoryTables = { accounts, channelPartners } as const
type DirKind = keyof typeof directoryTables

export type AccountRow = Account & { ownerName: string; ownerCluster: string }
export type PartnerRow = ChannelPartner & { ownerName: string; ownerCluster: string }

export function listDirectory(db: DB, kind: 'accounts'): Promise<AccountRow[]>
export function listDirectory(db: DB, kind: 'channelPartners'): Promise<PartnerRow[]>
export function listDirectory(db: DB, kind: DirKind): Promise<AccountRow[] | PartnerRow[]>
export function listDirectory(db: DB, kind: DirKind): Promise<AccountRow[] | PartnerRow[]> {
  const table: typeof accounts = directoryTables[kind] as any
  return db.select({ ...getTableColumns(table), ownerName: users.name, ownerCluster: users.cluster })
    .from(table).innerJoin(users, eq(users.id, table.ownerId)).orderBy(sql`lower(${table.name})`)
}

async function loadDirectory(db: DB, kind: DirKind, id: number): Promise<AccountRow & PartnerRow> {
  const table: typeof accounts = directoryTables[kind] as any
  const [row] = await db.select({ ...getTableColumns(table), ownerName: users.name, ownerCluster: users.cluster })
    .from(table).innerJoin(users, eq(users.id, table.ownerId)).where(eq(table.id, Number(id)))
  if (!row) throw new NotFoundError('Record not found')
  return row as AccountRow & PartnerRow
}

const canEdit = (user: PublicUser, row: { ownerId: number }) => isManager(user) || row.ownerId === user.id

export async function getAccount(db: DB, _user: PublicUser, id: number): Promise<AccountRow> {
  return loadDirectory(db, 'accounts', id)
}

/** Deals linked to an account that this user may see (salespeople: their own). */
export async function listAccountDeals(db: DB, user: PublicUser, accountId: number) {
  return db.select({
    id: deals.id, projectName: deals.projectName, salesStatus: deals.salesStatus, materialValueL: deals.materialValueL,
    expectedConv: deals.expectedConv, ownerName: users.name,
  }).from(deals).innerJoin(users, eq(users.id, deals.ownerId))
    .where(and(eq(deals.accountId, accountId), scope(user))).orderBy(desc(deals.updatedAt))
}

export async function saveDirectory(db: DB, user: PublicUser, kind: DirKind, id: number | null, input: Record<string, unknown>) {
  const table = directoryTables[kind]
  if (id == null) {
    const data: Record<string, any> = clean(kind, input)
    data.ownerId = await resolveOwner(db, user, input.ownerId, user.id)
    const [r] = await db.insert(table).values(data as any).returning({ id: table.id })
    return loadDirectory(db, kind, r.id)
  }
  const row = await loadDirectory(db, kind, id)
  if (!canEdit(user, row)) throw new ForbiddenError('Only the owner or a manager can edit this')
  const data: Record<string, any> = clean(kind, input, { partial: true })
  if ('ownerId' in input) data.ownerId = await resolveOwner(db, user, input.ownerId, row.ownerId)
  await db.update(table).set({ ...data, updatedAt: new Date() }).where(eq(table.id, row.id))
  return loadDirectory(db, kind, row.id)
}

export async function deleteDirectory(db: DB, user: PublicUser, kind: DirKind, id: number) {
  const table = directoryTables[kind]
  const row = await loadDirectory(db, kind, id)
  if (!canEdit(user, row)) throw new ForbiddenError('Only the owner or a manager can delete this')
  await db.delete(table).where(eq(table.id, row.id))
}

// ---------- dashboard & analysis ----------
function viewFilter(user: PublicUser, f: { cluster?: string; owner?: number }) {
  return and(
    scope(user),
    f.cluster && isManager(user) ? eq(users.cluster, f.cluster) : undefined,
    f.owner && isManager(user) ? eq(deals.ownerId, f.owner) : undefined,
  )
}

export async function getDashboard(db: DB, user: PublicUser, f: { cluster?: string; owner?: number } = {}, today = new Date()) {
  const where = viewFilter(user, f)
  const [dealRows, orderRows, s] = await Promise.all([
    db.select(getTableColumns(deals)).from(deals).innerJoin(users, eq(users.id, deals.ownerId)).where(where),
    db.select({ ...getTableColumns(orders), ownerId: deals.ownerId, businessSegment: deals.businessSegment, productSegment: deals.productSegment })
      .from(orders).innerJoin(deals, eq(deals.id, orders.dealId)).innerJoin(users, eq(users.id, deals.ownerId)).where(where),
    getSettings(db),
  ])
  const personCols = { id: users.id, name: users.name, cluster: users.cluster, territory: users.territory }
  let people: metrics.Person[]
  if (!isManager(user)) people = [{ id: user.id, name: user.name, cluster: user.cluster, territory: user.territory }]
  else {
    people = await db.select(personCols).from(users).where(and(
      eq(users.active, true), eq(users.role, 'sales'),
      f.cluster ? eq(users.cluster, f.cluster) : undefined, f.owner ? eq(users.id, f.owner) : undefined))
    const missing = [...new Set([...dealRows.map((d) => d.ownerId), ...orderRows.map((o) => o.ownerId)])].filter((id) => !people.some((p) => p.id === id))
    if (missing.length) people.push(...await db.select(personCols).from(users).where(inArray(users.id, missing)))
  }
  const topProjects = dealRows
    .filter((d) => OPEN_STATUSES.includes(d.salesStatus) && ['MEGA', 'ULTRA MEGA'].includes(d.projectCategory))
    .sort((a, b) => (b.projectCostCr ?? 0) - (a.projectCostCr ?? 0)).slice(0, 10)
    .map(({ id, projectName, clientName, projectCategory, projectCostCr, materialValueL, salesStatus }) =>
      ({ id, projectName, clientName, projectCategory, projectCostCr, materialValueL, salesStatus }))
  return {
    ...metrics.dashboard({ people, deals: dealRows, orders: orderRows, today, fyStartMonth: Number(s.fy_start_month) || 4 }),
    topProjects,
  }
}

export async function getWinLoss(db: DB, user: PublicUser, f: { from?: string; cluster?: string; owner?: number } = {}, today = new Date()) {
  const s = await getSettings(db)
  const from = /^\d{4}-\d{2}$/.test(f.from ?? '') ? f.from! : metrics.fyStart(today, Number(s.fy_start_month) || 4)
  const rows = await db.select(dealCols).from(deals).innerJoin(users, eq(users.id, deals.ownerId)).where(viewFilter(user, f))
  const closed = rows.filter((d) => ['WON', 'LOST'].includes(d.salesStatus) && (d.outcomeMonth || '') >= from)
    .sort((a, b) => (b.outcomeMonth || '').localeCompare(a.outcomeMonth || ''))
  return { ...metrics.winLoss(rows, from), deals: closed }
}

// ---------- CSV export ----------
export async function exportCsv(db: DB, user: PublicUser, what: string) {
  let rows: Record<string, unknown>[]
  let cols: string[]
  if (what === 'deals') {
    rows = await listDeals(db, user)
    cols = ['id', 'ownerName', 'ownerCluster', 'ownerTerritory', 'clientName', 'projectName', 'state', 'city', 'projectType', 'projectCostCr', 'projectCategory', 'businessSegment', 'subSegment',
      'consultant', 'pmc', 'projectStatus', 'specStatus', 'competitors', 'salesStatus', 'epcContractor', 'applicator', 'distributor',
      'productSegment', 'productName', 'areaOfApplication', 'qty', 'unit', 'materialValueL', 'expectedConv', 'probability', 'remarks',
      'contactPerson', 'contactNumber', 'outcomeMonth', 'quotationValueL', 'ourPosition', 'wonLostAgainst', 'competitorPosition',
      'reason1', 'reason2', 'reason3', 'outcomeRemarks', 'mustWin', 'supportRequired', 'createdAt', 'updatedAt']
  } else if (what === 'orders') {
    rows = await listOrders(db, user)
    cols = ['id', 'dealId', 'ownerName', 'convMonth', 'clientName', 'projectName', 'businessSegment', 'productSegment', 'productName',
      'materialQty', 'materialUnit', 'pricePerUnit', 'billedQty', 'cyProjQty', 'next3ProjQty', 'totalValueL', 'billedValueL',
      'balQty', 'balValueL', 'cyProjValueL', 'next3ValueL', 'spillQty', 'spillValueL', 'remarks']
  } else if (what === 'accounts' || what === 'channel') {
    const kind = what === 'accounts' ? 'accounts' : 'channelPartners'
    rows = await listDirectory(db, kind)
    const skip = new Set(['ownerId', 'ownerCluster', 'createdAt', 'updatedAt'])
    cols = ['id', 'ownerName', ...Object.keys(rows[0] ?? getTableColumns(directoryTables[kind])).filter((k) => !skip.has(k) && k !== 'id' && k !== 'ownerName')]
  } else {
    throw new NotFoundError('Unknown export')
  }
  const esc = (v: unknown) => {
    let s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v)
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s // keep spreadsheet apps from running formulas
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const header = cols.map((c) => c.replace(/([A-Z])/g, '_$1').toLowerCase())
  return '﻿' + [header.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\r\n')
}
