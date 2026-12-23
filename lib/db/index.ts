import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import * as schema from './schema'

export type Db = NodePgDatabase<typeof schema>

export function connect(url: string) {
  const pool = new Pool({ connectionString: url })
  return { db: drizzle(pool, { schema }) as Db, pool }
}

// Kept on globalThis so hot reload in development does not open a new pool each time.
const cache = globalThis as unknown as { avalonDb?: Db }

export function getDb(): Db {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set. Copy .env.example to .env.')
  return (cache.avalonDb ??= connect(process.env.DATABASE_URL).db)
}
