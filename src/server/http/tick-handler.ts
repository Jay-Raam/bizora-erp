import "server-only"
import { doWaitingWork } from "../background/due-work"
import { isServerless } from "../config"

const BETWEEN = 5_000
let last = 0

/**
 * The relay calls this when a reminder is due. It only does what waits anyway and says nothing, so
 * it needs no secret. Called too often, it refuses, and the relay tries again a moment later.
 */
export async function handleTick(): Promise<Response> {
  if (!isServerless()) return new Response(null, { status: 204 })
  if (Date.now() - last < BETWEEN) return new Response(null, { status: 429 })
  last = Date.now()
  await doWaitingWork()
  return new Response(null, { status: 204 })
}
