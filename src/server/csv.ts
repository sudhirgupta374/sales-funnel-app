import '@tanstack/react-start/server-only'
import { getDb } from './db.ts'
import { optionalUser } from './session.ts'
import { exportCsv } from './services.ts'

// Returns null when the request has no valid session.
export async function csvForRequest(what: string) {
  const user = await optionalUser()
  if (!user) return null
  return exportCsv(getDb(), user, what)
}
