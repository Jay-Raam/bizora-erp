import path from "node:path"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import pg from "pg"

/** Runs what is new in the folder `drizzle`, in one transaction. Needs the login that owns the tables. */
export async function runMigrations(connectionString: string) {
  const pool = new pg.Pool({ connectionString, max: 1 })
  try {
    await migrate(drizzle(pool), { migrationsFolder: path.resolve("drizzle") })
  } finally {
    await pool.end()
  }
}
