import '@tanstack/react-start/server-only'
// Who may do what, and small user lookups shared by the service modules.
import { and, eq } from 'drizzle-orm'
import type { DB } from './db.ts'
import { users, type PublicUser } from './schema.ts'
import { ForbiddenError, NotFoundError, ValidationError } from './errors.ts'
import type { Role } from '../lib/masters.ts'

export const publicUser = {
  id: users.id, name: users.name, email: users.email, role: users.role, region: users.region,
  cluster: users.cluster, territory: users.territory, unitId: users.unitId, state: users.state, city: users.city, active: users.active,
}

export const isManager = (u: PublicUser) => u.role === 'manager' || u.role === 'admin'
export const isAdmin = (u: PublicUser) => u.role === 'admin'

export const requireRole = (user: PublicUser, ...roles: Role[]) => {
  if (!roles.includes(user.role)) throw new ForbiddenError('Not allowed')
}

export async function getUser(db: DB, id: number): Promise<PublicUser> {
  const [u] = await db.select(publicUser).from(users).where(eq(users.id, id))
  if (!u) throw new NotFoundError('User not found')
  return u
}

/** Managers and admins may assign an owner; everyone else always owns what they create. */
export async function resolveOwner(db: DB, user: PublicUser, requested: unknown, fallback: number) {
  if (requested == null || requested === '' || !isManager(user)) return fallback
  const [u] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, Number(requested)), eq(users.active, true)))
  if (!u) throw new ValidationError('Owner must be an active user')
  return u.id
}
