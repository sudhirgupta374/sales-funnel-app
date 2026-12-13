import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import * as schema from '../src/server/schema.ts'
import type { DB } from '../src/server/db.ts'
import { seedReference } from '../src/server/services.ts'

// A fresh in-memory Postgres with the real migrations applied.
export async function testDb(): Promise<DB> {
  const db = drizzle({ client: new PGlite(), schema })
  await migrate(db, { migrationsFolder: './drizzle' })
  await seedReference(db as unknown as DB)
  return db as unknown as DB
}
