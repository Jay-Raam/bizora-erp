import "server-only"
import { eq, sql } from "drizzle-orm"
import { todayInIndia } from "@/shared/dates"
import { appDatabase } from "../../db/client"
import { recurringInvoices } from "../../db/schema"
import { AppError } from "../../errors"
import { logger } from "../../logger"
import { asPerson } from "../access/workspace"
import { writeDue } from "./recurring.service"

type Due = { id: string; branch_id: string; created_by: string; slug: string }

/** The daily job: writes the drafts that are due, each in the name of who set it up. */
export async function makeDueCopies(today = todayInIndia()): Promise<void> {
  const { rows } = await appDatabase().execute<Due>(
    sql`select * from recurring_due(${today})`
  )
  for (const due of rows) {
    // One that fails must not hold up the others. It says why, and is tried again tomorrow.
    try {
      await asPerson(due.created_by, due.slug, due.branch_id, (workspace) =>
        writeDue(workspace, due.id, today)
      )
    } catch (error) {
      logger.error(
        { err: error, recurringId: due.id },
        "A repeating invoice or bill failed"
      )
      const problem =
        error instanceof AppError ? error.message : "It could not be written."
      await asPerson(due.created_by, due.slug, due.branch_id, ({ tx }) =>
        tx
          .update(recurringInvoices)
          .set({ problem })
          .where(eq(recurringInvoices.id, due.id))
      ).catch(() => undefined)
    }
  }
}
