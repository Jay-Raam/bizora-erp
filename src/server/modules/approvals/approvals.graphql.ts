import "server-only"
import { z } from "zod"
import { approvalRuleSchema, standInSchema } from "@/shared/approvals/approval.schema"
import {
  APPROVAL_STATUSES,
  type approvalRules,
  type ApprovalStatus,
} from "../../db/schema"
import { AppError } from "../../errors"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import { definePage, defineSort } from "../../graphql/lists"
import * as lists from "./approval-list.service"
import * as rules from "./approval-rules.service"
import { decideApproval } from "./approvals.service"
import * as standIns from "./stand-ins.service"

const ApprovalStatusEnum = builder.enumType("ApprovalStatus", {
  values: APPROVAL_STATUSES,
})

type RowShape = {
  id: string
  kind: string
  title: string
  amount: number | null
  status: ApprovalStatus
  dueAt: Date | null
  requestedAt: Date
  requestedBy: string
  branch: string | null
}

const ApprovalRow = builder.objectRef<RowShape>("ApprovalRow").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    kind: t.exposeString("kind"),
    title: t.exposeString("title"),
    amount: t.expose("amount", { type: "Paise", nullable: true }),
    status: t.expose("status", { type: ApprovalStatusEnum }),
    dueAt: t.expose("dueAt", { type: "DateTime", nullable: true }),
    requestedAt: t.expose("requestedAt", { type: "DateTime" }),
    requestedBy: t.exposeString("requestedBy"),
    branch: t.exposeString("branch", {
      nullable: true,
      description: "Empty for the whole organisation.",
    }),
  }),
})
const ApprovalPage = definePage("ApprovalPage", ApprovalRow)
const ApprovalSort = defineSort("Approval", ["asked", "title"])

type ApprovalShape = Awaited<ReturnType<typeof lists.getApproval>>
type StepShape = ApprovalShape["steps"][number]

const ApprovalPerson = builder
  .objectRef<StepShape["people"][number]>("ApprovalPerson")
  .implement({
    fields: (t) => ({
      name: t.exposeString("name"),
      decision: t.exposeString("decision", { nullable: true }),
      decidedBy: t.exposeString("decidedBy", {
        nullable: true,
        description: "Set when a stand-in decided.",
      }),
      at: t.expose("at", { type: "DateTime", nullable: true }),
      comment: t.exposeString("comment"),
      escalated: t.exposeBoolean("escalated"),
    }),
  })
const ApprovalStepType = builder.objectRef<StepShape>("ApprovalStep").implement({
  fields: (t) => ({
    label: t.exposeString("label"),
    state: t.exposeString("state"),
    people: t.expose("people", { type: [ApprovalPerson] }),
  }),
})
const ApprovalDetail = builder
  .objectRef<ApprovalShape["details"][number]>("ApprovalDetail")
  .implement({
    fields: (t) => ({
      label: t.exposeString("label"),
      value: t.exposeString("value"),
      before: t.string({ nullable: true, resolve: (detail) => detail.before ?? null }),
    }),
  })
const Approval = builder.objectRef<ApprovalShape>("Approval").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    kind: t.exposeString("kind"),
    title: t.exposeString("title"),
    summary: t.exposeString("summary"),
    amount: t.expose("amount", { type: "Paise", nullable: true }),
    status: t.expose("status", { type: ApprovalStatusEnum }),
    dueAt: t.expose("dueAt", { type: "DateTime", nullable: true }),
    requestedAt: t.expose("requestedAt", { type: "DateTime" }),
    requestedBy: t.exposeString("requestedBy"),
    branch: t.exposeString("branch", { nullable: true }),
    ruleName: t.exposeString("ruleName"),
    path: t.exposeString("path", {
      description:
        "Where the record is, inside the workspace. Empty when the person may not open it.",
    }),
    waitsForMe: t.exposeBoolean("waitsForMe"),
    isMine: t.exposeBoolean("isMine"),
    details: t.expose("details", { type: [ApprovalDetail] }),
    attachment: t.string({
      nullable: true,
      resolve: (approval) => approval.attachment ?? null,
    }),
    steps: t.expose("steps", { type: [ApprovalStepType] }),
  }),
})

// ---------- Rules ----------

builder.scalarType("RuleDocument", {
  description: "The conditions and steps of an approval rule, as in approval.schema.ts.",
  serialize: (value) => value,
})

const ApprovalRule = builder
  .objectRef<typeof approvalRules.$inferSelect>("ApprovalRule")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      kind: t.exposeString("kind"),
      name: t.exposeString("name"),
      active: t.exposeBoolean("active"),
      conditions: t.expose("conditions", { type: "RuleDocument" }),
      steps: t.expose("steps", { type: "RuleDocument" }),
    }),
  })

// ---------- Stand-ins ----------

type StandInShape = Awaited<ReturnType<typeof standIns.listMyStandIns>>[number]

const StandIn = builder.objectRef<StandInShape>("StandIn").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    away: t.exposeString("away"),
    standIn: t.exposeString("standIn"),
    startsOn: t.expose("startsOn", { type: "Day" }),
    endsOn: t.expose("endsOn", { type: "Day" }),
    isMine: t.exposeBoolean("isMine"),
  }),
})
const Colleague = builder.objectRef<{ id: string; name: string }>("Colleague").implement({
  fields: (t) => ({ id: t.exposeID("id"), name: t.exposeString("name") }),
})

builder.queryFields((t) => ({
  approvalsWaitingForMe: t.field({
    type: [ApprovalRow],
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => lists.listWaitingForMe(inside(context)),
  }),
  otherApprovals: t.field({
    type: ApprovalPage,
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      first: t.arg.int(),
      after: t.arg.string(),
      search: t.arg.string(),
      sort: t.arg({ type: ApprovalSort }),
    },
    resolve: (_, args, context) => lists.listApprovals(inside(context), args),
  }),
  approval: t.field({
    type: Approval,
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: (_, { id }, context) =>
      lists.getApproval(inside(context), check(z.uuid(), id)),
  }),
  approvalRules: t.field({
    type: [ApprovalRule],
    extensions: allow("approvalRule.view"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => rules.listApprovalRules(inside(context)),
  }),
  myStandIns: t.field({
    type: [StandIn],
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => standIns.listMyStandIns(inside(context)),
  }),
  colleagues: t.field({
    type: [Colleague],
    description: "Names only, for choosing a stand-in or an approver.",
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => standIns.listColleagues(inside(context)),
  }),
}))

const commentSchema = z.string().trim().max(500, "Use 500 characters at most.")

builder.mutationFields((t) => ({
  decideApproval: t.boolean({
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      approve: t.arg.boolean({ required: true }),
      comment: t.arg.string({ required: true }),
    },
    resolve: async (_, { id, approve, comment }, context) => {
      const text = check(commentSchema, comment)
      if (!approve && text === "")
        throw new AppError("INVALID", "Say why, so the person can fix it.", "comment")
      await decideApproval(
        inside(context),
        check(z.uuid(), id),
        approve ? "approved" : "rejected",
        text
      )
      return true
    },
  }),
  saveApprovalRule: t.id({
    description: "Leave the id out to add a rule.",
    extensions: allow(["approvalRule.add", "approvalRule.edit"], { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id(),
      kind: t.arg.string({ required: true }),
      name: t.arg.string({ required: true }),
      active: t.arg.boolean({ required: true }),
      conditions: t.arg({ type: "RuleDocument", required: true }),
      steps: t.arg({ type: "RuleDocument", required: true }),
    },
    resolve: (_, { id, ...args }, context) =>
      rules.saveApprovalRule(
        inside(context),
        id ? check(z.uuid(), id) : null,
        check(approvalRuleSchema, args)
      ),
  }),
  moveApprovalRuleUp: t.boolean({
    extensions: allow("approvalRule.edit", { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, { id }, context) => {
      await rules.moveApprovalRuleUp(inside(context), check(z.uuid(), id))
      return true
    },
  }),
  deleteApprovalRule: t.boolean({
    extensions: allow("approvalRule.delete", { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, { id }, context) => {
      await rules.deleteApprovalRule(inside(context), check(z.uuid(), id))
      return true
    },
  }),
  addStandIn: t.boolean({
    extensions: allow("member", { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      standInId: t.arg.id({ required: true }),
      startsOn: t.arg({ type: "Day", required: true }),
      endsOn: t.arg({ type: "Day", required: true }),
    },
    resolve: async (_, args, context) => {
      await standIns.addStandIn(inside(context), check(standInSchema, args))
      return true
    },
  }),
  cancelStandIn: t.boolean({
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, { id }, context) => {
      await standIns.cancelStandIn(inside(context), check(z.uuid(), id))
      return true
    },
  }),
}))
