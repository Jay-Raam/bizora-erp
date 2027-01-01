import "server-only"
import { sql, type SQL } from "drizzle-orm"
import { AppError } from "../../errors"
import type { Workspace } from "../access/workspace"
import { needClean, needNotStopped } from "./words.service"

/**
 * The rules for groups are functions in drizzle/0069_chat_groups_security.sql: who may change what,
 * and the note about it, happen there together. Here their refusals become words for people.
 */
export async function ask<Row extends Record<string, unknown>>(
  { tx }: Workspace,
  query: SQL
) {
  try {
    return (await tx.execute<Row>(query)).rows
  } catch (error) {
    const { code } = ((error as Error).cause ?? error) as { code?: string }
    if (code === "42501") throw new AppError("NOT_ALLOWED", "Only an admin can do this.")
    if (code === "23514")
      throw new AppError(
        "CONFLICT",
        "Everybody here has to be in the team and to have opened Bizora once. 200 people at most."
      )
    throw error
  }
}

export const list = (people: string[]) => sql`${sql.param(people)}::uuid[]`

export async function createGroup(workspace: Workspace, name: string, people: string[]) {
  await needNotStopped(workspace)
  await needClean(workspace, name, "name")
  const [{ id }] = await ask<{ id: string }>(
    workspace,
    sql`select create_group_chat(${name}, ${list(people)}) as id`
  )
  return id
}
export const addToGroup = (workspace: Workspace, chatId: string, people: string[]) =>
  ask(workspace, sql`select add_to_group(${chatId}, ${list(people)})`)

/** With the person themselves it means leaving. */
export const takeFromGroup = (workspace: Workspace, chatId: string, personId: string) =>
  ask(workspace, sql`select take_from_group(${chatId}, ${personId})`)

export const setGroupAdmin = (
  workspace: Workspace,
  chatId: string,
  personId: string,
  isAdmin: boolean
) => ask(workspace, sql`select set_group_admin(${chatId}, ${personId}, ${isAdmin})`)

export async function renameGroup(workspace: Workspace, chatId: string, name: string) {
  await needClean(workspace, name, "name")
  await ask(workspace, sql`select rename_group(${chatId}, ${name})`)
}
