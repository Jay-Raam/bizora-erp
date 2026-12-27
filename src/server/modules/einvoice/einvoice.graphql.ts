import "server-only"
import { z } from "zod"
import { irnSchema, transportSchema } from "@/shared/trade/einvoice"
import { rightFor } from "@/shared/permissions"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import * as service from "./einvoice.service"

const Einvoice = builder
  .objectRef<NonNullable<Awaited<ReturnType<typeof service.findEinvoice>>>>("Einvoice")
  .implement({
    fields: (t) => ({
      irn: t.exposeString("irn"),
      ackNumber: t.exposeString("ackNumber"),
      ackDate: t.expose("ackDate", { type: "Day" }),
      signedQr: t.exposeString("signedQr"),
      ewayBill: t.exposeString("ewayBill"),
    }),
  })

const TransportInput = builder.inputType("TransportInput", {
  fields: (t) => ({
    distance: t.int({ required: true }),
    vehicleNumber: t.string({ required: true }),
    transporterGstin: t.string({ required: true }),
  }),
})

const id = z.uuid()
const mayWrite = allow([rightFor("invoice", "add")!, rightFor("creditNote", "add")!])

builder.queryFields((t) => ({
  einvoice: t.field({
    type: Einvoice,
    nullable: true,
    extensions: allow(["invoice.view", "creditNote.view"]),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      documentId: t.arg.id({ required: true }),
    },
    resolve: (_, args, context) =>
      service.findEinvoice(inside(context), check(id, args.documentId)),
  }),
}))

builder.mutationFields((t) => ({
  einvoiceFile: t.string({
    description: "The file to upload on the e-invoice portal.",
    extensions: mayWrite,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      documentId: t.arg.id({ required: true }),
      transport: t.arg({ type: TransportInput }),
    },
    resolve: (_, { documentId, transport }, context) =>
      service.getEinvoiceFile(
        inside(context),
        check(id, documentId),
        transport ? check(transportSchema, transport) : null
      ),
  }),
  recordEinvoice: t.boolean({
    extensions: mayWrite,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      documentId: t.arg.id({ required: true }),
      irn: t.arg.string({ required: true }),
      ackNumber: t.arg.string({ required: true }),
      ackDate: t.arg({ type: "Day", required: true }),
      signedQr: t.arg.string({ required: true }),
      ewayBill: t.arg.string({ required: true }),
    },
    resolve: async (_, args, context) => {
      const { irn, ackNumber, ackDate, signedQr, ewayBill } = args
      await service.recordEinvoice(
        inside(context),
        check(id, args.documentId),
        check(irnSchema, { irn, ackNumber, ackDate, signedQr, ewayBill })
      )
      return true
    },
  }),
}))
