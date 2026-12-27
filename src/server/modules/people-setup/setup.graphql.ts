import "server-only"
import { z } from "zod"
import {
  holidaySchema,
  leaveTypeSchema,
  shiftSchema,
} from "@/shared/people/people.schema"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import * as service from "./setup.service"

const id = z.uuid()
type SetupShape = Awaited<ReturnType<typeof service.getSetup>>

const LeaveGiven = builder.enumType("LeaveGiven", {
  values: ["yearly", "monthly"] as const,
})
const Department = builder
  .objectRef<SetupShape["departments"][number]>("Department")
  .implement({
    fields: (t) => ({ id: t.exposeID("id"), name: t.exposeString("name") }),
  })
const Shift = builder.objectRef<SetupShape["shifts"][number]>("Shift").implement({
  description: "Times are minutes after midnight.",
  fields: (t) => ({
    id: t.exposeID("id"),
    name: t.exposeString("name"),
    startsAt: t.exposeInt("startsAt"),
    endsAt: t.exposeInt("endsAt"),
    breakMinutes: t.exposeInt("breakMinutes"),
    graceMinutes: t.exposeInt("graceMinutes"),
    fullDayMinutes: t.exposeInt("fullDayMinutes"),
    halfDayMinutes: t.exposeInt("halfDayMinutes"),
    offDays: t.exposeIntList("offDays"),
    isDefault: t.exposeBoolean("isDefault"),
  }),
})
const Holiday = builder.objectRef<SetupShape["holidays"][number]>("Holiday").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    date: t.expose("date", { type: "Day" }),
    name: t.exposeString("name"),
    branchId: t.exposeID("branchId", { nullable: true }),
  }),
})
const LeaveType = builder
  .objectRef<SetupShape["leaveTypes"][number]>("LeaveType")
  .implement({
    description: "Amounts are half days.",
    fields: (t) => ({
      id: t.exposeID("id"),
      name: t.exposeString("name"),
      paid: t.exposeBoolean("paid"),
      perYear: t.exposeInt("perYear"),
      given: t.expose("given", { type: LeaveGiven }),
      carryMax: t.exposeInt("carryMax"),
    }),
  })
const Setup = builder.objectRef<SetupShape>("PeopleSetup").implement({
  fields: (t) => ({
    departments: t.expose("departments", { type: [Department] }),
    shifts: t.expose("shifts", { type: [Shift] }),
    holidays: t.expose("holidays", { type: [Holiday] }),
    leaveTypes: t.expose("leaveTypes", { type: [LeaveType] }),
  }),
})

const ShiftInput = builder.inputType("ShiftInput", {
  fields: (t) => ({
    name: t.string({ required: true }),
    startsAt: t.int({ required: true }),
    endsAt: t.int({ required: true }),
    breakMinutes: t.int({ required: true }),
    graceMinutes: t.int({ required: true }),
    fullDayMinutes: t.int({ required: true }),
    halfDayMinutes: t.int({ required: true }),
    offDays: t.intList({ required: true }),
  }),
})
const LeaveTypeInput = builder.inputType("LeaveTypeInput", {
  fields: (t) => ({
    name: t.string({ required: true }),
    paid: t.boolean({ required: true }),
    perYear: t.int({ required: true }),
    given: t.field({ type: LeaveGiven, required: true }),
    carryMax: t.int({ required: true }),
  }),
})
const HolidayInput = builder.inputType("HolidayInput", {
  fields: (t) => ({
    date: t.field({ type: "Day", required: true }),
    name: t.string({ required: true }),
    branchId: t.id(),
  }),
})

builder.queryField("peopleSetup", (t) =>
  t.field({
    type: Setup,
    description: "Departments, shifts, holidays and kinds of leave. Nothing private.",
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => service.getSetup(inside(context)),
  })
)

const maySetUp = allow("workingTime.edit")

builder.mutationFields((t) => ({
  saveDepartment: t.id({
    extensions: maySetUp,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id(),
      name: t.arg.string({ required: true }),
    },
    resolve: (_, args, context) => {
      const { name } = check(
        z.object({ name: z.string().trim().min(2, "Enter a name.").max(80) }),
        args
      )
      return service.saveDepartment(
        inside(context),
        args.id ? check(id, args.id) : null,
        name
      )
    },
  }),
  saveShift: t.id({
    extensions: maySetUp,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id(),
      values: t.arg({ type: ShiftInput, required: true }),
    },
    resolve: (_, { values, ...args }, context) =>
      service.saveShift(
        inside(context),
        args.id ? check(id, args.id) : null,
        check(shiftSchema, values)
      ),
  }),
  assignShift: t.boolean({
    extensions: allow("attendance.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      employeeId: t.arg.id({ required: true }),
      shiftId: t.arg.id({ required: true }),
      startsOn: t.arg({ type: "Day", required: true }),
    },
    resolve: async (_, { employeeId, shiftId, startsOn }, context) => {
      await service.assignShift(
        inside(context),
        check(id, employeeId),
        check(id, shiftId),
        startsOn
      )
      return true
    },
  }),
  addHoliday: t.boolean({
    extensions: maySetUp,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      values: t.arg({ type: HolidayInput, required: true }),
    },
    resolve: async (_, { values }, context) => {
      await service.addHoliday(
        inside(context),
        check(holidaySchema, { ...values, branchId: values.branchId ?? null })
      )
      return true
    },
  }),
  removeHoliday: t.boolean({
    extensions: maySetUp,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.removeHoliday(inside(context), check(id, args.id))
      return true
    },
  }),
  saveLeaveType: t.id({
    extensions: maySetUp,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id(),
      values: t.arg({ type: LeaveTypeInput, required: true }),
    },
    resolve: (_, { values, ...args }, context) =>
      service.saveLeaveType(
        inside(context),
        args.id ? check(id, args.id) : null,
        check(leaveTypeSchema, values)
      ),
  }),
  closeLeaveType: t.boolean({
    extensions: maySetUp,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.closeLeaveType(inside(context), check(id, args.id))
      return true
    },
  }),
}))
