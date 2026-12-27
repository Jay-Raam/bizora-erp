import "server-only"
import { sql } from "drizzle-orm"
import { appDatabase } from "../../db/client"
import { logger } from "../../logger"
import { asSystem } from "../access/workspace"
import "../approval-subjects"
import { attendToRequest } from "./approvals.service"

/** Looks after requests whose reminder or deadline has come. Returns how many there were. */
export async function attendToApprovals(): Promise<number> {
  const { rows } = await appDatabase().execute<{ org_id: string; request_id: string }>(
    sql`select * from approvals_needing_attention()`
  )
  let handled = 0
  for (const { org_id, request_id } of rows) {
    // One request that cannot be handled must not hold up the others.
    try {
      await asSystem(org_id, (workspace) => attendToRequest(workspace, request_id))
      handled += 1
    } catch (error) {
      logger.error(
        { err: error, requestId: request_id },
        "An approval deadline was not handled"
      )
    }
  }
  return handled
}
