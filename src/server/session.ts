import '@tanstack/react-start/server-only'
// Request-scoped helpers for server functions and server routes: the session cookie, the signed-in user,
// login throttling and error masking. Server-only: importing this from client code fails the build.
import { deleteCookie, getCookie, getRequest, getRequestHeader, getRequestIP, setCookie } from '@tanstack/react-start/server'
import { isNotFound, isRedirect, notFound } from '@tanstack/react-router'
import { getDb } from './db.ts'
import { SESSION_COOKIE, SESSION_DAYS } from './auth.ts'
import * as svc from './services.ts'
import type { PublicUser } from './schema.ts'

export class AuthError extends Error { status = 401 }

/** Runs a handler; validation/permission errors keep their message, anything else (database errors…) is logged and hidden. */
export async function run<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err: any) {
    if (isNotFound(err) || isRedirect(err)) throw err // router control flow: the route shows its 404 / follows the redirect
    if (err?.status) throw new Error(err.message)
    console.error(err)
    throw new Error('Something went wrong. Please try again.')
  }
}

/** For loaders' GET functions: a missing (or not visible) record becomes the route's 404 instead of an error. */
export const orNotFound = <T>(p: Promise<T>) => p.catch((err) => { throw err instanceof svc.NotFoundError ? notFound() : err })

export const sessionToken = () => getCookie(SESSION_COOKIE)

/** The signed-in user for this request, or null. */
export const optionalUser = () => svc.userForToken(getDb(), sessionToken())

export async function requireUser(): Promise<PublicUser> {
  const user = await optionalUser()
  if (!user) throw new AuthError('Your session has ended. Please sign in again.')
  return user
}

/** Runs `fn` with the database and the signed-in user, rejecting anonymous requests. */
export const authed = <T>(fn: (db: ReturnType<typeof getDb>, user: PublicUser) => Promise<T>) =>
  run(async () => fn(getDb(), await requireUser()))

export function startSession(token: string) {
  const https = new URL(getRequest().url).protocol === 'https:' || getRequestHeader('x-forwarded-proto') === 'https'
  setCookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', path: '/', secure: https, maxAge: SESSION_DAYS * 86400 })
}

export const endSession = () => deleteCookie(SESSION_COOKIE, { path: '/' })

// Per-instance login throttle (10 attempts per IP + email per 15 minutes).
const attempts = new Map<string, { count: number; since: number }>()
export function loginThrottle(email: string) {
  const key = `${getRequestIP({ xForwardedFor: true }) ?? ''}|${email}`
  const now = Date.now()
  const rec = attempts.get(key) ?? { count: 0, since: now }
  if (now - rec.since > 15 * 60e3) { rec.count = 0; rec.since = now }
  rec.count += 1
  attempts.set(key, rec)
  if (rec.count > 10) throw new svc.ForbiddenError('Too many attempts. Try again in 15 minutes.')
  return { clear: () => attempts.delete(key) }
}
