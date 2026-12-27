import { getTableName, sql, type SQL } from "drizzle-orm"
import type { PgColumn } from "drizzle-orm/pg-core"

/**
 * A column of the outer query, for use inside a query within it. Drizzle writes a selected column
 * without its table when nothing is joined, and "id" would then mean the id of the inner table.
 */
export const outerColumn = (column: PgColumn): SQL =>
  sql`${sql.identifier(getTableName(column.table))}.${sql.identifier(column.name)}`
