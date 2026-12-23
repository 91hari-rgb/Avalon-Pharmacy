import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { connect } from '../lib/db'

const { db, pool } = connect(process.env.DATABASE_URL!)
await migrate(db, { migrationsFolder: 'drizzle' })
await pool.end()
console.log('Database is up to date.')
