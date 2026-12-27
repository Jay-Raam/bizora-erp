import "server-only"
import { and, eq, gte, isNull, or, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import type { StandInValues } from "@/shared/approvals/approval.schema"
import { formatDate, todayInIndia } from "@/shared/dates"
import { memberships, standIns, users } from "../../db/schema"
import { AppError, notFound } from "../../errors"
import type { Workspace } from "../access/workspace"
import { recordHistory } from "../history/record"

/** Current and coming stand-ins that this person gave or was given. */
export async function listMyStandIns({ tx, access }: Workspace) {
  const away = alias(users, "away")
  const helper = alias(users, "helper")
  return tx
    .select({
      id: standIns.id,
      away: away.name,
      standIn: helper.name,
      startsOn: standIns.startsOn,
      endsOn: standIns.endsOn,
      isMine: sql<boolean>`${standIns.userId} = ${access.user.id}`,
    })
    .from(standIns)
    .innerJoin(away, eq(away.id, standIns.userId))
    .innerJoin(helper, eq(helper.id, standIns.standInId))
    .where(
      and(
        eq(standIns.orgId, access.organisation.id),
        isNull(standIns.cancelledAt),
        gte(standIns.endsOn, todayInIndia()),
        or(eq(standIns.userId, access.user.id), eq(standIns.standInId, access.user.id))
      )
    )
    .orderBy(standIns.startsOn)
}

/** Colleagues who can be chosen as a stand-in. */
export async function listColleagues({ tx, access }: Workspace) {
  return tx
    .select({ id: users.id, name: users.name })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.orgId, access.organisation.id),
        sql`${users.id} <> ${access.user.id}`
      )
    )
    .orderBy(users.name)
    .limit(500)
}

export async function addStandIn(workspace: Workspace, values: StandInValues) {
  const { tx, access } = workspace
  if (values.standInId === access.user.id) {
    throw new AppError("INVALID", "Choose someone other than yourself.", "standInId")
  }
  if (values.endsOn < todayInIndia()) {
    throw new AppError("INVALID", "The last day has already passed.", "endsOn")
  }
  const person = (await listColleagues(workspace)).find(
    (colleague) => colleague.id === values.standInId
  )
  if (!person) throw notFound("The person")
  await tx
    .insert(standIns)
    .values({ ...values, orgId: access.organisation.id, userId: access.user.id })
  await recordHistory(workspace, {
    action: "standIn.added",
    entityType: "person",
    entityId: person.id,
    label: person.name,
    changes: [
      {
        field: "Days",
        before: null,
        after: `${formatDate(values.startsOn)} to ${formatDate(values.endsOn)}`,
      },
    ],
  })
}

export async function cancelStandIn(workspace: Workspace, id: string) {
  const [cancelled] = await workspace.tx
    .update(standIns)
    .set({ cancelledAt: new Date() })
    .where(
      and(
        eq(standIns.id, id),
        eq(standIns.userId, workspace.access.user.id),
        isNull(standIns.cancelledAt)
      )
    )
    .returning()
  if (!cancelled) throw notFound("The stand-in")
  const [person] = await workspace.tx
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, cancelled.standInId))
  await recordHistory(workspace, {
    action: "standIn.cancelled",
    entityType: "person",
    entityId: cancelled.standInId,
    label: person?.name ?? "Someone who left",
  })
}
