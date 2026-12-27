import "server-only"
import { z } from "zod"
import { todayInIndia } from "@/shared/dates"
import { leaveSchema } from "@/shared/people/people.schema"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import { definePage, defineSort } from "../../graphql/lists"
import { requireMe } from "../employees/employees.service"
import { balancesOf, type LeaveBalance as BalanceShape } from "./balances.service"
import * as service from "./leave.service"

const id = z.uuid()

const LeaveStatus = builder.enumType("LeaveStatus", {
  values: ["approval", "approved", "stopped", "cancelled"] as const,
})
const LeaveView = builder.enumType("LeaveView", { values: service.LEAVE_VIEWS })
const LeavePart = builder.enumType("LeavePart", {
  values: ["whole", "first", "second"] as const,
})

const LeaveBalance = builder.objectRef<BalanceShape>("LeaveBalance").implement({
  description: "All amounts are half days.",
  fields: (t) => ({
    leaveTypeId: t.exposeID("leaveTypeId"),
    name: t.exposeString("name"),
    paid: t.exposeBoolean("paid"),
    given: t.exposeInt("given"),
    taken: t.exposeInt("taken"),
    waiting: t.exposeInt("waiting"),
    left: t.exposeInt("left"),
  }),
})

type RowShape = Awaited<ReturnType<typeof service.listLeave>>["rows"][number]
const LeaveRow = builder.objectRef<RowShape>("LeaveRow").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    employeeId: t.exposeID("employeeId"),
    name: t.exposeString("name"),
    type: t.exposeString("type"),
    from: t.expose("from", { type: "Day" }),
    to: t.expose("to", { type: "Day" }),
    halfDays: t.exposeInt("halfDays"),
    reason: t.exposeString("reason"),
    status: t.expose("status", { type: LeaveStatus }),
  }),
})
const LeavePage = definePage("LeavePage", LeaveRow)
const LeaveSort = defineSort("Leave", ["from", "name"])
const LeaveResult = builder
  .objectRef<Awaited<ReturnType<typeof service.requestLeave>>>("LeaveResult")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      status: t.expose("status", { type: LeaveStatus }),
    }),
  })
const LeaveInput = builder.inputType("LeaveInput", {
  fields: (t) => ({
    leaveTypeId: t.id({ required: true }),
    from: t.field({ type: "Day", required: true }),
    to: t.field({ type: "Day", required: true }),
    part: t.field({ type: LeavePart, required: true }),
    reason: t.string({ required: true }),
  }),
})
const thisYear = () => Number(todayInIndia().slice(0, 4))

builder.queryFields((t) => ({
  leave: t.field({
    type: LeavePage,
    extensions: allow("leave.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      view: t.arg({ type: LeaveView }),
      first: t.arg.int(),
      after: t.arg.string(),
      search: t.arg.string(),
      sort: t.arg({ type: LeaveSort }),
    },
    resolve: (_, args, context) => service.listLeave(inside(context), args),
  }),
  leaveBalances: t.field({
    type: [LeaveBalance],
    extensions: allow("leave.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      employeeId: t.arg.id({ required: true }),
    },
    resolve: async (_, { employeeId }, context) => {
      const employee = check(id, employeeId)
      const balances = await balancesOf(inside(context), [employee], thisYear())
      return balances.get(employee)!
    },
  }),
  myLeave: t.field({
    type: LeavePage,
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }), after: t.arg.string() },
    resolve: async (_, { after }, context) => {
      const workspace = inside(context)
      const me = await requireMe(workspace)
      return service.listLeave(workspace, { after, first: 10, employeeId: me.id })
    },
  }),
  myLeaveBalances: t.field({
    type: [LeaveBalance],
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: async (_, _args, context) => {
      const workspace = inside(context)
      const me = await requireMe(workspace)
      return (await balancesOf(workspace, [me.id], thisYear())).get(me.id)!
    },
  }),
}))

builder.mutationFields((t) => ({
  enterLeave: t.field({
    type: LeaveResult,
    description: "HR enters leave for somebody else.",
    extensions: allow("leave.add"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      employeeId: t.arg.id({ required: true }),
      values: t.arg({ type: LeaveInput, required: true }),
    },
    resolve: (_, { employeeId, values }, context) =>
      service.requestLeave(
        inside(context),
        check(id, employeeId),
        check(leaveSchema, values)
      ),
  }),
  askForLeave: t.field({
    type: LeaveResult,
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      values: t.arg({ type: LeaveInput, required: true }),
    },
    resolve: async (_, { values }, context) => {
      const workspace = inside(context)
      const me = await requireMe(workspace)
      return service.requestLeave(workspace, me.id, check(leaveSchema, values))
    },
  }),
  withdrawLeave: t.boolean({
    description: "One's own request, or with the right to look after attendance.",
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.withdrawLeave(inside(context), check(id, args.id))
      return true
    },
  }),
  cancelLeave: t.boolean({
    description: "One's own leave before it starts. Later only for HR.",
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.cancelLeave(inside(context), check(id, args.id))
      return true
    },
  }),
}))
