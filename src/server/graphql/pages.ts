import "server-only"
import { sql, type SQL } from "drizzle-orm"
import type { PgColumn, PgTable } from "drizzle-orm/pg-core"
import { z } from "zod"
import { MOST_COUNTED } from "@/shared/app"
import type { Transaction } from "../db/client"
import { AppError } from "../errors"

/** The same paging, sorting and searching for every list in the API. */

export const DEFAULT_PAGE_SIZE = 25
export const MAX_PAGE_SIZE = 100

export type PageRequest<SortField extends string> = {
  first?: number | null
  after?: string | null
  search?: string | null
  sort?: { field: SortField; descending: boolean } | null
}

export type Page<Row> = { rows: Row[]; total: number; nextCursor: string | null }

/**
 * Counts what fits, and stops above MOST_COUNTED. Counting everything would take longer each year,
 * and the list then says "over 10,000".
 */
export async function countRows(
  tx: Transaction,
  table: PgTable,
  filter: SQL | undefined
): Promise<number> {
  const some = tx
    .select({ one: sql`1`.as("one") })
    .from(table)
    .where(filter)
    .limit(MOST_COUNTED + 1)
    .as("some")
  const [{ count }] = await tx.select({ count: sql<number>`count(*)::int` }).from(some)
  return count
}

/** A column people may sort by, and its PostgreSQL type for reading the cursor back. */
export type SortColumn = {
  column: PgColumn | SQL
  type: "text" | "bigint" | "date" | "timestamptz"
}

const cursorSchema = z.tuple([z.string(), z.string().max(500), z.uuid()])

export function decodeCursor(
  cursor: string,
  field: string
): { value: string; id: string } {
  try {
    const [cursorField, value, id] = cursorSchema.parse(
      JSON.parse(Buffer.from(cursor, "base64url").toString())
    )
    if (cursorField !== field) throw new Error("The sort order changed")
    return { value, id }
  } catch {
    throw new AppError(
      "INVALID",
      "This page link is out of date. Go back to the first page."
    )
  }
}

/**
 * Continues after the last row instead of counting past rows, so page 1,000 is as fast as
 * page 1. The id settles ties, so no row is repeated or missed.
 */
export function pageAfter<SortField extends string>(
  request: PageRequest<SortField>,
  columns: Record<SortField, SortColumn>,
  id: PgColumn,
  fallback: { field: SortField; descending: boolean }
) {
  const sort = request.sort ?? fallback
  const { column, type } = columns[sort.field]
  const size = Math.min(Math.max(request.first ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE)
  const direction = sql.raw(sort.descending ? "desc" : "asc")

  let after: SQL | undefined
  if (request.after) {
    const cursor = decodeCursor(request.after, sort.field)
    const compare = sql.raw(sort.descending ? "<" : ">")
    after = sql`(${column}, ${id}) ${compare} (${cursor.value}::${sql.raw(type)}, ${cursor.id}::uuid)`
  }
  return {
    size,
    after,
    orderBy: sql`${column} ${direction}, ${id} ${direction}`,
    sortValue: sql<string>`${column}::text`,
    /** Ask for one row more than the page size, and pass them all here. */
    finish<Row extends { id: string; sortValue: string }>(
      rows: Row[],
      total: number
    ): Page<Row> {
      const page = rows.slice(0, size)
      const last = page.at(-1)
      const hasMore = rows.length > size && last !== undefined
      return {
        rows: page,
        total,
        nextCursor: hasMore
          ? Buffer.from(JSON.stringify([sort.field, last.sortValue, last.id])).toString(
              "base64url"
            )
          : null,
      }
    },
  }
}

/** Finds text anywhere in the column. Special characters in the search are taken literally. */
export const contains = (column: PgColumn | SQL, search: string): SQL =>
  sql`${column} ilike ${searchPattern(search)}`

/** For `ilike`: the text anywhere, with nothing in it that has a meaning of its own. */
export function searchPattern(search: string): string {
  const escaped = search
    .trim()
    .slice(0, 100)
    .replace(/[\\%_]/g, "\\$&")
  return `%${escaped}%`
}
