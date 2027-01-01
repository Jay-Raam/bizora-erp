import "server-only"
import { z } from "zod"
import { contactSchema } from "@/shared/trade/contact.schema"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import { definePage, defineSort } from "../../graphql/lists"
import { TdsKindEnum } from "../tds/tds-kind"
import * as service from "./contacts.service"
import { mayReadContacts } from "./contacts.service"

export const SideEnum = builder.enumType("Side", {
  values: ["sales", "purchases"] as const,
})

type ContactRowShape = Awaited<ReturnType<typeof service.listContacts>>["rows"][number]

const ContactRow = builder.objectRef<ContactRowShape>("ContactRow").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    name: t.exposeString("name"),
    gstin: t.exposeString("gstin", { nullable: true }),
    stateCode: t.exposeString("stateCode"),
    email: t.exposeString("email"),
    phone: t.exposeString("phone"),
    closed: t.boolean({ resolve: (contact) => contact.closedAt !== null }),
    owed: t.expose("owed", {
      type: "Paise",
      description: "Open invoices or bills, less advances and notes not used yet.",
    }),
  }),
})
const ContactPage = definePage("ContactPage", ContactRow)
const ContactSort = defineSort("Contact", ["name", "owed"])

const Contact = builder
  .objectRef<Awaited<ReturnType<typeof service.getContact>>>("Contact")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      name: t.exposeString("name"),
      isCustomer: t.exposeBoolean("isCustomer"),
      isVendor: t.exposeBoolean("isVendor"),
      gstin: t.exposeString("gstin", { nullable: true }),
      stateCode: t.exposeString("stateCode"),
      address: t.exposeString("address"),
      email: t.exposeString("email"),
      phone: t.exposeString("phone"),
      termsDays: t.exposeInt("termsDays"),
      creditLimit: t.expose("creditLimit", {
        type: "Paise",
        nullable: true,
        description: "The most a customer may owe. Empty for no limit.",
      }),
      pan: t.exposeString("pan", {
        nullable: true,
        description: "Only for people who may change contacts.",
      }),
      hasPan: t.exposeBoolean("hasPan"),
      tdsKind: t.expose("tdsKind", { type: TdsKindEnum, nullable: true }),
      priceListId: t.exposeID("priceListId", { nullable: true }),
      priceList: t.exposeString("priceList", {
        nullable: true,
        description: "Its name.",
      }),
      closed: t.boolean({ resolve: (contact) => contact.closedAt !== null }),
      owesUs: t.expose("owesUs", { type: "Paise" }),
      weOwe: t.expose("weOwe", { type: "Paise" }),
    }),
  })

const ContactInput = builder.inputType("ContactInput", {
  fields: (t) => ({
    name: t.string({ required: true }),
    isCustomer: t.boolean({ required: true }),
    isVendor: t.boolean({ required: true }),
    gstin: t.string({ required: true }),
    stateCode: t.string({ required: true }),
    address: t.string({ required: true }),
    email: t.string({ required: true }),
    phone: t.string({ required: true }),
    termsDays: t.int({ required: true }),
    creditLimit: t.field({ type: "Paise" }),
    pan: t.string(),
    tdsKind: t.field({ type: TdsKindEnum }),
    priceListId: t.id(),
  }),
})

// The service then checks the side: customers or vendors.
const mayRead = allow([...mayReadContacts("sales"), ...mayReadContacts("purchases")])

builder.queryFields((t) => ({
  contacts: t.field({
    type: ContactPage,
    extensions: mayRead,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      side: t.arg({ type: SideEnum, required: true }),
      closed: t.arg.boolean(),
      first: t.arg.int(),
      after: t.arg.string(),
      search: t.arg.string(),
      sort: t.arg({ type: ContactSort }),
    },
    resolve: (_, args, context) => service.listContacts(inside(context), args),
  }),
  contact: t.field({
    type: Contact,
    extensions: mayRead,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: (_, { id }, context) =>
      service.getContact(inside(context), check(z.uuid(), id)),
  }),
}))

builder.mutationFields((t) => ({
  saveContact: t.id({
    description: "Leave the id out for a new contact.",
    extensions: allow(["customer.add", "customer.edit", "vendor.add", "vendor.edit"]),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id(),
      values: t.arg({ type: ContactInput, required: true }),
    },
    resolve: (_, { id, values }, context) =>
      service.saveContact(
        inside(context),
        id ? check(z.uuid(), id) : null,
        check(contactSchema, values)
      ),
  }),
  setContactClosed: t.boolean({
    extensions: allow(["customer.delete", "vendor.delete"]),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      closed: t.arg.boolean({ required: true }),
    },
    resolve: async (_, { id, closed }, context) => {
      await service.setContactClosed(inside(context), check(z.uuid(), id), closed)
      return true
    },
  }),
}))
