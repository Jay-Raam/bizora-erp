import "server-only"
import { z } from "zod"
import type { HistoryChange } from "../../db/schema"
import { allWith } from "@/shared/permissions"
import { AppError } from "../../errors"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import { definePage, defineSort } from "../../graphql/lists"
import * as service from "./history.service"

type HistoryEntry = {
  id: string
  at: Date
  person: string
  role: string
  action: string
  entityType: string
  label: string
  branch: string | null
  changes: HistoryChange[]
  ip: string | null
}

const Change = builder.objectRef<HistoryChange>("HistoryChange").implement({
  fields: (t) => ({
    field: t.exposeString("field"),
    before: t.exposeString("before", { nullable: true }),
    after: t.exposeString("after", { nullable: true }),
  }),
})

const Entry = builder.objectRef<HistoryEntry>("HistoryEntry").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    at: t.expose("at", { type: "DateTime" }),
    person: t.exposeString("person"),
    role: t.exposeString("role"),
    action: t.exposeString("action"),
    entityType: t.exposeString("entityType"),
    label: t.exposeString("label"),
    branch: t.exposeString("branch", { nullable: true }),
    changes: t.expose("changes", { type: [Change] }),
    ip: t.exposeString("ip", { nullable: true }),
  }),
})
const HistoryPage = definePage("HistoryPage", Entry)
const HistorySort = defineSort("History", ["when", "person", "action"])

builder.queryFields((t) => ({
  history: t.field({
    type: HistoryPage,
    description:
      "All of it, or what happened to one record, which has a right of its own.",
    extensions: allow(["history.view", ...allWith("history")]),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      first: t.arg.int(),
      after: t.arg.string(),
      search: t.arg.string(),
      sort: t.arg({ type: HistorySort }),
      entityType: t.arg.string(),
      entityId: t.arg.id(),
    },
    resolve: (_, args, context) =>
      service.listHistory(inside(context), {
        ...args,
        entityId: args.entityId ? check(z.uuid(), args.entityId) : null,
      }),
  }),
  historyProblem: t.int({
    description:
      "The number of the first damaged entry, or empty when the history is intact.",
    nullable: true,
    extensions: allow("history.view"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => {
      const workspace = inside(context)
      if (workspace.scope !== "all") {
        throw new AppError(
          "NOT_ALLOWED",
          "Only someone who sees every branch can check the whole history."
        )
      }
      return service.findHistoryProblem(workspace)
    },
  }),
}))
