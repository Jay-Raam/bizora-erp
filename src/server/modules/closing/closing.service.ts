import "server-only"
import { and, desc, eq, lte, sql } from "drizzle-orm"
import { formatDate, todayInIndia, type IsoDate } from "@/shared/dates"
import { closings, journals, organisations, users } from "../../db/schema"
import { AppError, notFound } from "../../errors"
import type { Workspace } from "../access/workspace"
import { requestApproval } from "../approvals/approvals.service"
import { registerApprovalSubject } from "../approvals/subjects"
import { recordHistory } from "../history/record"
import { nameOrLeft } from "../team/person-name"

const describeDay = (day: IsoDate | null) => (day ? formatDate(day) : "Nothing closed")

/** Closes every day up to this one. Nothing can be posted there until it is opened again. */
export async function closeBooks(workspace: Workspace, through: IsoDate) {
  const { tx, access } = workspace
  const previous = access.organisation.closedThrough
  if (through >= todayInIndia()) {
    throw new AppError("INVALID", "Only days that are over can be closed.", "through")
  }
  if (previous && through <= previous) {
    throw new AppError(
      "INVALID",
      `The books are already closed up to ${formatDate(previous)}.`,
      "through"
    )
  }
  // First, so that entries being posted right now are finished before the check below.
  await setClosedThrough(workspace, previous, through)
  const waiting = await tx.$count(
    journals,
    and(
      eq(journals.orgId, access.organisation.id),
      eq(journals.status, "approval"),
      lte(journals.date, through)
    )
  )
  if (waiting > 0) {
    throw new AppError(
      "CONFLICT",
      `${waiting} ${waiting === 1 ? "journal" : "journals"} in these days still ${waiting === 1 ? "waits" : "wait"} for approval. Finish them first.`,
      "through"
    )
  }
  const [closing] = await tx
    .insert(closings)
    .values({
      orgId: access.organisation.id,
      kind: "close",
      through,
      previous,
      status: "done",
      createdBy: access.user.id,
    })
    .returning()
  await recordChange(workspace, closing)
}

/** Opens closed days again. Leave the day out to open everything. Goes through approval rules. */
export async function reopenBooks(
  workspace: Workspace,
  through: IsoDate | null,
  reason: string
): Promise<"done" | "approval"> {
  const { tx, access } = workspace
  const previous = access.organisation.closedThrough
  if (!previous) throw new AppError("CONFLICT", "The books are open already.")
  if (through && through >= previous) {
    throw new AppError(
      "INVALID",
      `Choose a day before ${formatDate(previous)}.`,
      "through"
    )
  }
  const waiting = await tx.$count(
    closings,
    and(eq(closings.orgId, access.organisation.id), eq(closings.status, "approval"))
  )
  if (waiting > 0)
    throw new AppError("CONFLICT", "A request to open the books is already waiting.")

  const [closing] = await tx
    .insert(closings)
    .values({
      orgId: access.organisation.id,
      kind: "reopen",
      through,
      previous,
      reason,
      status: "approval",
      createdBy: access.user.id,
    })
    .returning()
  const needsApproval = await requestApproval(workspace, {
    kind: "reopening",
    subjectId: closing.id,
    subjectVersion: 1,
    branchId: null,
    title: through
      ? `Open the books after ${formatDate(through)}`
      : "Open all closed books",
    amount: null,
  })
  if (needsApproval) return "approval"
  await applyReopening(workspace, closing.id)
  return "done"
}

async function applyReopening(workspace: Workspace, id: string) {
  const { tx, access } = workspace
  const [closing] = await tx
    .update(closings)
    .set({ status: "done" })
    .where(
      and(
        eq(closings.orgId, access.organisation.id),
        eq(closings.id, id),
        eq(closings.status, "approval")
      )
    )
    .returning()
  if (!closing) throw notFound("The request")
  await setClosedThrough(workspace, closing.previous, closing.through)
  await recordChange(workspace, closing)
}

/** Works only while the last closed day is still the one that was seen. */
async function setClosedThrough(
  { tx, access }: Workspace,
  previous: IsoDate | null,
  through: IsoDate | null
) {
  const changed = await tx
    .update(organisations)
    .set({ closedThrough: through })
    .where(
      and(
        eq(organisations.id, access.organisation.id),
        sql`${organisations.closedThrough} is not distinct from ${previous}::date`
      )
    )
    .returning({ id: organisations.id })
  if (changed.length === 0) {
    throw new AppError(
      "CONFLICT",
      "The closed days have changed in the meantime. Look again and repeat it."
    )
  }
}

function recordChange(workspace: Workspace, closing: typeof closings.$inferSelect) {
  return recordHistory(workspace, {
    action: closing.kind === "close" ? "books.closed" : "books.opened",
    entityType: "closing",
    entityId: closing.id,
    label: "Books",
    changes: [
      {
        field: "Closed up to",
        before: describeDay(closing.previous),
        after: describeDay(closing.through),
      },
      ...(closing.reason
        ? [{ field: "Reason", before: null, after: closing.reason }]
        : []),
    ],
  })
}

export async function listClosings({ tx, access }: Workspace) {
  return tx
    .select({
      id: closings.id,
      kind: closings.kind,
      through: closings.through,
      reason: closings.reason,
      status: closings.status,
      createdAt: closings.createdAt,
      createdBy: nameOrLeft,
    })
    .from(closings)
    .leftJoin(users, eq(users.id, closings.createdBy))
    .where(eq(closings.orgId, access.organisation.id))
    .orderBy(desc(closings.id))
    .limit(50)
}

registerApprovalSubject("reopening", {
  sensitive: true,
  onApproved: (workspace, id) => applyReopening(workspace, id),
  onStopped: async ({ tx }, id) => {
    await tx.update(closings).set({ status: "stopped" }).where(eq(closings.id, id))
  },
  describe: async ({ tx, access }, id) => {
    const [closing] = await tx
      .select()
      .from(closings)
      .where(and(eq(closings.orgId, access.organisation.id), eq(closings.id, id)))
    if (!closing) throw notFound("The request")
    return {
      summary: "Entries can then be added to these days again",
      path: "/accounting/closing",
      details: [
        {
          label: "Closed up to",
          before: describeDay(closing.previous),
          value: describeDay(closing.through),
        },
        { label: "Reason", value: closing.reason },
      ],
    }
  },
})
