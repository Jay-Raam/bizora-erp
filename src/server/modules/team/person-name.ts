import "server-only"
import { sql } from "drizzle-orm"
import { users } from "../../db/schema"

/**
 * The name of the person in a list. The database shows only people who are in the team now, so join
 * `users` with a left join: otherwise the work of somebody who left would disappear with them.
 */
export const nameOrLeft = sql<string>`coalesce(${users.name}, 'Someone who left')`
