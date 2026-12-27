import "server-only"
import { z } from "zod"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import * as service from "./api-keys.service"

const ApiKey = builder
  .objectRef<Awaited<ReturnType<typeof service.listApiKeys>>[number]>("ApiKey")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      name: t.exposeString("name"),
      starts: t.exposeString("starts"),
      createdAt: t.expose("createdAt", { type: "DateTime" }),
      lastUsedAt: t.expose("lastUsedAt", { type: "DateTime", nullable: true }),
      madeBy: t.exposeString("madeBy", { nullable: true }),
    }),
  })

builder.queryFields((t) => ({
  apiKeys: t.field({
    type: [ApiKey],
    extensions: allow("apiKey.view"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => service.listApiKeys(inside(context)),
  }),
}))

builder.mutationFields((t) => ({
  createApiKey: t.string({
    description: "Returns the key, which is shown only this once.",
    extensions: allow("apiKey.add", { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      name: t.arg.string({ required: true }),
    },
    resolve: (_, { name }, context) =>
      service.createApiKey(
        inside(context),
        check(
          z.string().trim().min(3, "Say what it is for.").max(60, "60 at most."),
          name
        )
      ),
  }),
  revokeApiKey: t.boolean({
    extensions: allow("apiKey.delete"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.revokeApiKey(inside(context), check(z.uuid(), args.id))
      return true
    },
  }),
}))
