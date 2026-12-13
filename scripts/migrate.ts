// Creates/updates the database tables (drizzle/ migrations) and seeds settings + the product catalogue.
// Usage: npm run db:migrate   (reads DATABASE_URL from .env.local)
import { Pool } from '@neondatabase/serverless'
import { drizzle } from 'drizzle-orm/neon-serverless'
import { migrate } from 'drizzle-orm/neon-serverless/migrator'
import * as schema from '../src/server/schema.ts'
import { seedReference } from '../src/server/services.ts'
import type { DB } from '../src/server/db.ts'

// Migrations use the direct (unpooled) connection when available.
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL
if (!url) {
  console.error('DATABASE_URL is not set. Run `neon env pull` or add it to .env.local.')
  process.exit(1)
}
const pool = new Pool({ connectionString: url })
const db = drizzle({ client: pool, schema })
await migrate(db, { migrationsFolder: './drizzle' })
await seedReference(db as unknown as DB)
await pool.end()
console.log('Database is up to date.')
