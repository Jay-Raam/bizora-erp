import "server-only"
import { sql, type SQL } from "drizzle-orm"
import type { PgColumn } from "drizzle-orm/pg-core"
import type { Permission } from "@/shared/permissions"
import type { Workspace } from "./workspace"

/**
 * Customers, vendors, items and accounts belong to branches. A list of branches says which see a
 * record, and no list means all of them. PostgreSQL hides the rest, see app_in_view.
 */
export type BranchList = string[] | null

/** A new record belongs to the branch being worked in, or to all of them in their view. */
export const newList = ({ scope }: Workspace): BranchList =>
  scope === "all" ? null : scope

export const isListed = (list: BranchList, branchId: string) =>
  list === null || list.includes(branchId)

export const listedIn = (column: PgColumn, branchId: string): SQL =>
  sql`(${column} is null or ${branchId} = any(${column}))`

/** Records that some branch would see beside this list. */
export const sharesBranch = (column: PgColumn, list: BranchList): SQL | undefined =>
  list === null
    ? undefined
    : sql`(${column} is null or ${column} && array[${sql.join(
        list.map((id) => sql`${id}::uuid`),
        sql`, `
      )}])`

/** Changing what every branch sees needs the right in all of them. */
export const mayChange = (
  { access }: Workspace,
  permission: Permission,
  list: BranchList
) =>
  list === null
    ? access.canEverywhere(permission)
    : list.some((branchId) => access.can(permission, branchId))

/** Two people adding the same thing at the same moment take turns, so the check sees it. */
export const takeTurnsFor = ({ tx, access }: Workspace, key: string) =>
  tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`${access.organisation.id} ${key}`}, 0))`
  )
