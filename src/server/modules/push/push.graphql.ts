import "server-only"
import { pushAddressSchema, pushDeviceSchema } from "@/shared/push/push.schema"
import { allow } from "../../graphql/access-rules"
import { builder, check } from "../../graphql/builder"
import { signedIn } from "../../graphql/context"
import { pushKeys } from "../../security/push-keys"
import * as service from "./push.service"

builder.queryFields((t) => ({
  pushKey: t.string({
    description: "The public key that a browser asks for before it takes notifications.",
    extensions: allow("signed-in"),
    resolve: () => pushKeys().publicKey,
  }),
  pushDeviceKnown: t.boolean({
    extensions: allow("signed-in"),
    args: { endpoint: t.arg.string({ required: true }) },
    resolve: (_, { endpoint }, context) =>
      service.isKnown(signedIn(context), check(pushAddressSchema, endpoint)),
  }),
}))

builder.mutationFields((t) => ({
  savePushDevice: t.boolean({
    extensions: allow("signed-in"),
    args: {
      endpoint: t.arg.string({ required: true }),
      publicKey: t.arg.string({ required: true }),
      secret: t.arg.string({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.saveDevice(signedIn(context), check(pushDeviceSchema, args))
      return true
    },
  }),
  removePushDevice: t.boolean({
    extensions: allow("signed-in"),
    args: { endpoint: t.arg.string({ required: true }) },
    resolve: async (_, { endpoint }, context) => {
      await service.removeDevice(signedIn(context), check(pushAddressSchema, endpoint))
      return true
    },
  }),
}))
