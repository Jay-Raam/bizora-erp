import "server-only"
import { doEverythingDue } from "../background/due-work"
import { getConfig } from "../config"
import { isSame, sha256 } from "../security/crypto"

/** Vercel calls this once a day, with the secret that only it and we know. */
export async function handleCron(request: Request): Promise<Response> {
  const { CRON_SECRET } = getConfig()
  const given = request.headers.get("authorization") ?? ""
  // Hashed first, so that both have the same length and the time it takes tells nothing.
  const isVercel =
    CRON_SECRET !== "" && isSame(sha256(given), sha256(`Bearer ${CRON_SECRET}`))
  if (!isVercel) return new Response(null, { status: 404 })
  await doEverythingDue()
  return Response.json({ ok: true })
}
