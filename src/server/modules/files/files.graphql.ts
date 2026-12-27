import "server-only"
import { z } from "zod"
import { FILE_KINDS } from "@/shared/people/files"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import * as service from "./files.service"

/** Lists and removes files. Adding and opening them is in `http/files-handler.ts`. */

const FileKindEnum = builder.enumType("FileKind", { values: FILE_KINDS })
const EmployeeFile = builder.objectRef<service.EmployeeFile>("EmployeeFile").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    kind: t.expose("kind", { type: FileKindEnum }),
    name: t.exposeString("name"),
    bytes: t.exposeInt("bytes"),
    isShared: t.exposeBoolean("isShared"),
    addedBy: t.exposeString("addedBy"),
    addedAt: t.expose("addedAt", { type: "DateTime" }),
  }),
})

builder.queryFields((t) => ({
  employeeFiles: t.field({
    type: [EmployeeFile],
    extensions: allow("employeeFile.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      employeeId: t.arg.id({ required: true }),
    },
    resolve: (_, { employeeId }, context) =>
      service.listFiles(inside(context), check(z.uuid(), employeeId)),
  }),
  myFiles: t.field({
    type: [EmployeeFile],
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => service.listMyFiles(inside(context)),
  }),
}))

builder.mutationFields((t) => ({
  removeEmployeeFile: t.boolean({
    extensions: allow("employeeFile.delete"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, { id }, context) => {
      await service.removeFile(inside(context), check(z.uuid(), id))
      return true
    },
  }),
}))
