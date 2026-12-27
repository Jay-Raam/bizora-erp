import { sql } from "drizzle-orm"
import { appDatabase } from "@/server/db/client"

export const dynamic = "force-dynamic"

/** For the load balancer. Says only whether this copy can work. */
export async function GET() {
  try {
    await appDatabase().execute(sql`select 1`)
    return Response.json({ ok: true })
  } catch {
    return Response.json({ ok: false }, { status: 503 })
  }
}
