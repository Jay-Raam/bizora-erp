import "server-only"
import { Redis } from "ioredis"
import { getConfig, isServerless } from "../config"
import { AppError } from "../errors"
import { logger } from "../logger"

const store = globalThis as typeof globalThis & { keelRedis?: Promise<Redis> }

async function connect(): Promise<Redis> {
  const { REDIS_URL } = getConfig()
  if (REDIS_URL === "memory") {
    // Loaded only when asked for, so production never needs this package.
    const { default: MemoryRedis } = await import("ioredis-mock")
    return new MemoryRedis() as unknown as Redis
  }
  const redis = new Redis(REDIS_URL, {
    maxRetriesPerRequest: 1,
    // On Vercel the first command after a sleep has to connect again.
    commandTimeout: isServerless() ? 4_000 : 1_000,
    connectTimeout: 3_000,
  })
  redis.on("error", (error) => logger.error({ err: error }, "Redis connection failed"))
  return redis
}

export function getRedis(): Promise<Redis> {
  store.keelRedis ??= connect()
  return store.keelRedis
}

/** For steps that are unsafe without Redis, such as counting wrong codes. They stop instead of guessing. */
export async function requireRedis<Result>(
  work: (redis: Redis) => Promise<Result>
): Promise<Result> {
  try {
    return await work(await getRedis())
  } catch (error) {
    if (error instanceof AppError) throw error
    logger.error({ err: error }, "Redis is not answering")
    throw new AppError(
      "UNAVAILABLE",
      "This is not working right now. Please try again in a minute."
    )
  }
}

export async function closeRedis() {
  if (!store.keelRedis) return
  ;(await store.keelRedis).disconnect()
  store.keelRedis = undefined
}
