import "server-only"
import { z } from "zod"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import * as service from "./closing.service"

const reasonSchema = z
  .string()
  .trim()
  .min(5, "Say why the books have to be opened.")
  .max(300, "Use 300 characters at most.")

type ClosingShape = Awaited<ReturnType<typeof service.listClosings>>[number]

const Closing = builder.objectRef<ClosingShape>("Closing").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    kind: t.exposeString("kind"),
    through: t.expose("through", { type: "Day", nullable: true }),
    reason: t.exposeString("reason"),
    status: t.exposeString("status"),
    createdAt: t.expose("createdAt", { type: "DateTime" }),
    createdBy: t.exposeString("createdBy"),
  }),
})

builder.queryFields((t) => ({
  closings: t.field({
    type: [Closing],
    extensions: allow("closing.view"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => service.listClosings(inside(context)),
  }),
}))

builder.mutationFields((t) => ({
  closeBooks: t.boolean({
    extensions: allow("closing.add"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      through: t.arg({ type: "Day", required: true }),
    },
    resolve: async (_, { through }, context) => {
      await service.closeBooks(inside(context), through)
      return true
    },
  }),
  reopenBooks: t.boolean({
    description: "Returns true when it still needs approval.",
    extensions: allow("closing.edit", { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      through: t.arg({
        type: "Day",
        description: "The day that stays closed. Leave out to open everything.",
      }),
      reason: t.arg.string({ required: true }),
    },
    resolve: async (_, { through, reason }, context) => {
      const result = await service.reopenBooks(
        inside(context),
        through ?? null,
        check(reasonSchema, reason)
      )
      return result === "approval"
    },
  }),
}))
