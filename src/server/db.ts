import '@tanstack/react-start/server-only'
import { Pool } from '@neondatabase/serverless'
import { drizzle } from 'drizzle-orm/neon-serverless'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import * as schema from './schema.ts'

// Any Postgres drizzle database with our schema (Neon in production, PGlite in tests).
export type DB = PgDatabase<PgQueryResultHKT, typeof schema>

let db: DB | undefined

export function getDb(): DB {
  if (!db) {
    const url = process.env.DATABASE_URL
    if (!url) throw new Error('DATABASE_URL is not set. Add your Neon connection string to .env (locally) or the Vercel project settings.')
    db = drizzle({ client: new Pool({ connectionString: url }), schema }) as unknown as DB
  }
  return db
}
