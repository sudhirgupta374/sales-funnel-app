import '@tanstack/react-start/server-only'
import { getDb } from './db.ts'
import { optionalUser } from './session.ts'
import { exportProjectsCsv } from './services.ts'

// Returns null when the request has no valid session.
export async function csvForRequest() {
  const user = await optionalUser()
  if (!user) return null
  return exportProjectsCsv(getDb(), user)
}
