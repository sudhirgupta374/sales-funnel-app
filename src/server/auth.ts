import '@tanstack/react-start/server-only'
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>

export const SESSION_DAYS = 30
export const SESSION_COOKIE = 'sf_session'

export async function hashPassword(password: string) {
  const salt = randomBytes(16)
  const hash = await scrypt(password, salt, 64)
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`
}

export async function verifyPassword(password: string, stored: string) {
  const [scheme, saltHex, hashHex] = String(stored).split('$')
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false
  const expected = Buffer.from(hashHex, 'hex')
  const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length)
  return timingSafeEqual(expected, actual)
}

export function passwordProblem(password: unknown) {
  if (typeof password !== 'string' || password.length < 8) return 'Password must be at least 8 characters'
  return null
}

export const newToken = () => randomBytes(32).toString('hex')
// Only a hash of the session token is stored, so a database leak does not expose live sessions.
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex')
