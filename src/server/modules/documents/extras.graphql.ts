import "server-only"
import { z } from "zod"
import { paperEmailSchema } from "@/shared/documents/paper-sharing"
import {
  commentSchema,
  reminderSettingsSchema,
  type ReminderSettings,
} from "@/shared/documents/reminders"
import type { Permission } from "@/shared/permissions"
import { ALL_DOCUMENT_KINDS } from "@/shared/trade/document-kinds"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import * as reminders from "../reminders/reminders.service"
import * as service from "./extras.service"

type Extras = Awaited<ReturnType<typeof service.listExtras>>

const FileType = builder.objectRef<Extras["files"][number]>("DocumentFile").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    name: t.exposeString("name"),
    addedBy: t.exposeString("addedBy"),
    addedAt: t.expose("addedAt", { type: "DateTime" }),
    mayRemove: t.exposeBoolean("mayRemove"),
  }),
})
const CommentType = builder
  .objectRef<Extras["comments"][number]>("DocumentComment")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      text: t.exposeString("text"),
      author: t.exposeString("author"),
      at: t.expose("at", { type: "DateTime" }),
    }),
  })
const ReminderType = builder
  .objectRef<Extras["reminders"][number]>("PaymentReminder")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      to: t.exposeString("to"),
      at: t.expose("at", { type: "DateTime" }),
      automatic: t.exposeBoolean("automatic"),
    }),
  })
const ExtrasType = builder.objectRef<Extras>("DocumentExtras").implement({
  fields: (t) => ({
    mayAddFiles: t.exposeBoolean("mayAddFiles"),
    files: t.expose("files", { type: [FileType] }),
    comments: t.expose("comments", { type: [CommentType] }),
    reminders: t.expose("reminders", { type: [ReminderType] }),
  }),
})
const SettingsType = builder.objectRef<ReminderSettings>("ReminderSettings").implement({
  fields: (t) => ({
    active: t.exposeBoolean("active"),
    days: t.exposeIntList("days"),
    message: t.exposeString("message"),
  }),
})

// The service then checks the exact right for the kind and the branch.
const mayRead = allow(ALL_DOCUMENT_KINDS.map((kind): Permission => `${kind}.view`))
const id = z.uuid()

builder.queryFields((t) => ({
  documentExtras: t.field({
    type: ExtrasType,
    description: "Files, comments and reminders kept with one document.",
    extensions: mayRead,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: (_, args, context) =>
      service.listExtras(inside(context), check(id, args.id)),
  }),
  reminderSettings: t.field({
    type: SettingsType,
    extensions: allow("papers.edit"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => reminders.getReminderSettings(inside(context)),
  }),
}))

builder.mutationFields((t) => ({
  addDocumentComment: t.boolean({
    extensions: mayRead,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      text: t.arg.string({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.addComment(
        inside(context),
        check(id, args.id),
        check(commentSchema, args.text)
      )
      return true
    },
  }),
  removeDocumentFile: t.boolean({
    extensions: mayRead,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      fileId: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.removeFile(
        inside(context),
        check(id, args.id),
        check(id, args.fileId)
      )
      return true
    },
  }),
  sendPaymentReminder: t.boolean({
    description: "Emails the customer of an invoice that is not paid yet.",
    extensions: allow("invoice.add"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      to: t.arg.string({ required: true }),
      message: t.arg.string({ required: true }),
    },
    resolve: async (_, { to, message, ...args }, context) => {
      await reminders.sendReminder(
        inside(context),
        check(id, args.id),
        check(paperEmailSchema, { to, message })
      )
      return true
    },
  }),
  saveReminderSettings: t.boolean({
    extensions: allow("papers.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      active: t.arg.boolean({ required: true }),
      days: t.arg.intList({ required: true }),
      message: t.arg.string({ required: true }),
    },
    resolve: async (_, { active, days, message }, context) => {
      await reminders.saveReminderSettings(
        inside(context),
        check(reminderSettingsSchema, { active, days, message })
      )
      return true
    },
  }),
}))
