import "server-only"
import type { ObjectRef } from "@pothos/core"
import { builder } from "./builder"
import type { Page } from "./pages"

/** Adds the page type for a list: the rows, the total, and where the next page starts. */
export function definePage<Row>(
  name: string,
  row: ObjectRef<typeof builder.$inferSchemaTypes, Row>
) {
  return builder.objectRef<Page<Row>>(name).implement({
    fields: (t) => ({
      rows: t.expose("rows" as never, { type: [row] } as never),
      total: t.exposeInt("total"),
      nextCursor: t.exposeString("nextCursor", { nullable: true }),
    }),
  })
}

/** Adds the sort input for a list. Only the named columns can be sorted by. */
export function defineSort<const Field extends string>(
  name: string,
  fields: readonly Field[]
) {
  const SortField = builder.enumType(`${name}SortField`, { values: fields })
  return builder.inputType(`${name}Sort`, {
    fields: (t) => ({
      field: t.field({ type: SortField, required: true }),
      descending: t.boolean({ required: true }),
    }),
  })
}
