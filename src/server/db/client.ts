import "server-only"
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres"
import pg from "pg"
import { attachDatabasePool } from "@vercel/functions"
import { getConfig, isServerless } from "../config"
import { logger } from "../logger"
import * as schema from "./schema"

export type Database = NodePgDatabase<typeof schema>
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0]

type Pools = { app: pg.Pool; auth: pg.Pool }

// Kept on globalThis so that code reloads in development do not open new pools.
const store = globalThis as typeof globalThis & { keelPools?: Pools }

/** The usual one: a server that is always there, connected directly. */
const ALWAYS_ON: pg.PoolConfig = {
  max: 10,
  connectionTimeoutMillis: 5_000,
  idleTimeoutMillis: 30_000,
  statement_timeout: 10_000,
  lock_timeout: 5_000,
  idle_in_transaction_session_timeout: 15_000,
}
/**
 * On Vercel many small copies share one database, through a pooler that does not take these time
 * limits. `pnpm demo:setup` sets them on the logins instead. The first connection wakes the
 * database, which takes some seconds.
 */
const SERVERLESS: pg.PoolConfig = {
  max: 3,
  connectionTimeoutMillis: 15_000,
  idleTimeoutMillis: 5_000,
}

function createPool(address: string): pg.Pool {
  const pool = new pg.Pool({
    // Both mean the same to this program today, but only the second keeps its meaning.
    connectionString: address.replace("sslmode=require", "sslmode=verify-full"),
    ...(isServerless() ? SERVERLESS : ALWAYS_ON),
  })
  // Closes unused connections before Vercel puts this copy to sleep.
  if (isServerless()) attachDatabasePool(pool)
  pool.on("error", (error) =>
    logger.error({ err: error }, "Idle database connection failed")
  )
  return pool
}

function pools(): Pools {
  store.keelPools ??= {
    app: createPool(getConfig().DATABASE_URL),
    auth: createPool(getConfig().DATABASE_AUTH_URL),
  }
  return store.keelPools
}

/** Business data. Use it through workspace.ts, which sets whose data may be seen. */
export const appDatabase = (): Database => drizzle(pools().app, { schema })

/** People, sessions and codes. Only the auth module and the mail job use this. */
export const authDatabase = (): Database => drizzle(pools().auth, { schema })

export async function closeDatabases() {
  if (!store.keelPools) return
  await Promise.all([store.keelPools.app.end(), store.keelPools.auth.end()])
  store.keelPools = undefined
}
