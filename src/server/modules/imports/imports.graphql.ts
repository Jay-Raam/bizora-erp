import "server-only"
import { z } from "zod"
import { IMPORT_KINDS, IMPORT_RIGHTS, MAX_IMPORT_ROWS } from "@/shared/imports/import"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import * as service from "./imports.service"

const ImportKindEnum = builder.enumType("ImportKind", { values: IMPORT_KINDS })

const ImportLine = builder.inputType("ImportLine", {
  fields: (t) => ({ cells: t.stringList({ required: true }) }),
})

const ImportProblem = builder
  .objectRef<service.ImportProblem>("ImportProblem")
  .implement({
    fields: (t) => ({
      line: t.exposeInt("line"),
      column: t.exposeString("column"),
      message: t.exposeString("message"),
    }),
  })

const ImportReport = builder.objectRef<service.ImportReport>("ImportReport").implement({
  fields: (t) => ({
    rows: t.exposeInt("rows"),
    saved: t.exposeBoolean("saved"),
    waiting: t.exposeBoolean("waiting"),
    problems: t.expose("problems", { type: [ImportProblem] }),
  }),
})

/** The headings and the rows, each cell short enough for any field it could go into. */
const tableSchema = z
  .array(z.array(z.string().max(400)).max(30))
  .max(MAX_IMPORT_ROWS + 1, `Use ${MAX_IMPORT_ROWS} rows at most. Split the file.`)

builder.mutationFields((t) => ({
  runImport: t.field({
    type: ImportReport,
    description: "Checks the rows of a spreadsheet, and saves all of them or none.",
    extensions: allow(IMPORT_RIGHTS, { heavy: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      kind: t.arg({ type: ImportKindEnum, required: true }),
      table: t.arg({ type: [ImportLine], required: true }),
      save: t.arg.boolean({ required: true }),
      branchId: t.arg.id(),
      date: t.arg({ type: "Day" }),
      accountId: t.arg.id(),
    },
    resolve: (_, args, context) =>
      service.runImport(inside(context), {
        kind: args.kind,
        table: check(
          tableSchema,
          args.table.map((line) => line.cells)
        ),
        save: args.save,
        branchId: args.branchId ? check(z.uuid(), args.branchId) : null,
        date: args.date ?? null,
        accountId: args.accountId ? check(z.uuid(), args.accountId) : null,
      }),
  }),
}))
