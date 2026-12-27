import "server-only"
import { IMAGE_KINDS, type ImageFacts } from "@/shared/documents/branding"
import {
  paperSchema,
  paymentDetailsSchema,
  type DocumentSettings,
  type PaymentDetails,
  type Terms,
} from "@/shared/documents/document-settings.schema"
import type { Permission } from "@/shared/permissions"
import { ALL_DOCUMENT_KINDS } from "@/shared/trade/document-kinds"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import { listImages, removeImage } from "./images.service"
import * as service from "./settings.service"

const ImageKindEnum = builder.enumType("ImageKind", { values: IMAGE_KINDS })

export const ImageType = builder.objectRef<ImageFacts>("OrganisationImage").implement({
  fields: (t) => ({
    kind: t.expose("kind", { type: ImageKindEnum }),
    version: t.exposeString("version"),
    width: t.exposeInt("width"),
    height: t.exposeInt("height"),
  }),
})

const TermsType = builder.objectRef<Terms>("Terms").implement({
  fields: (t) => ({
    invoice: t.exposeString("invoice"),
    quote: t.exposeString("quote"),
    purchaseOrder: t.exposeString("purchaseOrder"),
  }),
})

const PaymentDetailsType = builder.objectRef<PaymentDetails>("PaymentDetails").implement({
  fields: (t) => ({
    accountName: t.exposeString("accountName"),
    bankName: t.exposeString("bankName"),
    accountNumber: t.exposeString("accountNumber"),
    ifsc: t.exposeString("ifsc"),
    upi: t.exposeString("upi"),
  }),
})

type Shape = DocumentSettings & { images: ImageFacts[] }

const SettingsType = builder.objectRef<Shape>("DocumentSettings").implement({
  fields: (t) => ({
    color: t.exposeString("color"),
    thanks: t.exposeString("thanks"),
    terms: t.expose("terms", { type: TermsType }),
    signatoryName: t.exposeString("signatoryName"),
    signatoryTitle: t.exposeString("signatoryTitle"),
    payment: t.expose("payment", { type: PaymentDetailsType }),
    images: t.expose("images", { type: [ImageType] }),
  }),
})

const TermsInput = builder.inputType("TermsInput", {
  fields: (t) => ({
    invoice: t.string({ required: true }),
    quote: t.string({ required: true }),
    purchaseOrder: t.string({ required: true }),
  }),
})
const PaperInput = builder.inputType("PaperInput", {
  fields: (t) => ({
    color: t.string({ required: true }),
    thanks: t.string({ required: true }),
    terms: t.field({ type: TermsInput, required: true }),
    signatoryName: t.string({ required: true }),
    signatoryTitle: t.string({ required: true }),
  }),
})
const PaymentDetailsInput = builder.inputType("PaymentDetailsInput", {
  fields: (t) => ({
    accountName: t.string({ required: true }),
    bankName: t.string({ required: true }),
    accountNumber: t.string({ required: true }),
    ifsc: t.string({ required: true }),
    upi: t.string({ required: true }),
  }),
})

builder.queryField("documentSettings", (t) =>
  t.field({
    type: SettingsType,
    description: "What is printed on papers. All of it stands on every invoice anyway.",
    extensions: allow([
      "papers.edit",
      ...ALL_DOCUMENT_KINDS.map((kind): Permission => `${kind}.view`),
    ]),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: async (_, _args, context) => {
      const workspace = inside(context)
      const settings = await service.getSettings(workspace)
      return { ...settings, images: await listImages(workspace) }
    },
  })
)

builder.mutationFields((t) => ({
  savePaper: t.boolean({
    extensions: allow("papers.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      values: t.arg({ type: PaperInput, required: true }),
    },
    resolve: async (_, { values }, context) => {
      await service.savePaper(inside(context), check(paperSchema, values))
      return true
    },
  }),
  savePaymentDetails: t.boolean({
    description: "Customers pay to this account, so it asks who is there first.",
    extensions: allow("papers.edit", { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      values: t.arg({ type: PaymentDetailsInput, required: true }),
    },
    resolve: async (_, { values }, context) => {
      await service.savePayment(inside(context), check(paymentDetailsSchema, values))
      return true
    },
  }),
  removeImage: t.boolean({
    extensions: allow("papers.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      kind: t.arg({ type: ImageKindEnum, required: true }),
    },
    resolve: async (_, { kind }, context) => {
      await removeImage(inside(context), kind)
      return true
    },
  }),
}))
