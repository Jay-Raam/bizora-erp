import "server-only"
import { z } from "zod"
import { addDays, todayInIndia } from "@/shared/dates"
import { DAY_KINDS, type DayKind } from "@/shared/people/day"
import { correctionSchema, punchRowSchema } from "@/shared/people/people.schema"
import { PUNCHES_AT_ONCE } from "@/shared/people/punch-file"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import type { Workspace } from "../access/workspace"
import { getEmployee, listEmployees, requireMe } from "../employees/employees.service"
import * as service from "./attendance.service"
import { findClosing } from "./month-lock"
import { loadCalendar } from "./work-calendar"

const id = z.uuid()
const monthSchema = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/, "Choose a month.")

const DayKindEnum = builder.enumType("DayKind", {
  values: Object.keys(DAY_KINDS) as DayKind[],
})

const AttendanceDay = builder
  .objectRef<service.AttendanceDay>("AttendanceDay")
  .implement({
    fields: (t) => ({
      date: t.expose("date", { type: "Day" }),
      kind: t.expose("kind", { type: DayKindEnum }),
      cameAt: t.expose("cameAt", { type: "DateTime", nullable: true }),
      leftAt: t.expose("leftAt", { type: "DateTime", nullable: true }),
      workedMinutes: t.exposeInt("workedMinutes"),
      lateMinutes: t.exposeInt("lateMinutes"),
      overtimeMinutes: t.exposeInt("overtimeMinutes"),
    }),
  })
const Totals = builder
  .objectRef<service.AttendanceMonth["totals"]>("AttendanceTotals")
  .implement({
    description: "Present, leave and absent are half days.",
    fields: (t) => ({
      present: t.exposeInt("present"),
      leave: t.exposeInt("leave"),
      absent: t.exposeInt("absent"),
      lateDays: t.exposeInt("lateDays"),
      overtimeMinutes: t.exposeInt("overtimeMinutes"),
      missing: t.exposeInt("missing"),
    }),
  })
const Month = builder
  .objectRef<service.AttendanceMonth & { closed: boolean }>("AttendanceMonth")
  .implement({
    fields: (t) => ({
      days: t.expose("days", { type: [AttendanceDay] }),
      totals: t.expose("totals", { type: Totals }),
      closed: t.exposeBoolean("closed"),
    }),
  })

type SheetRow = service.AttendanceMonth & { id: string; name: string; code: string }
const SheetRowType = builder.objectRef<SheetRow>("AttendanceRow").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    name: t.exposeString("name"),
    code: t.exposeString("code"),
    days: t.expose("days", { type: [AttendanceDay] }),
    totals: t.expose("totals", { type: Totals }),
  }),
})
type SheetShape = {
  rows: SheetRow[]
  total: number
  nextCursor: string | null
  closed: boolean
}
const Sheet = builder.objectRef<SheetShape>("AttendanceSheet").implement({
  fields: (t) => ({
    rows: t.expose("rows", { type: [SheetRowType] }),
    total: t.exposeInt("total"),
    nextCursor: t.exposeString("nextCursor", { nullable: true }),
    closed: t.exposeBoolean("closed"),
  }),
})

const OpenPoint = builder
  .objectRef<Awaited<ReturnType<typeof service.findOpenPoints>>[number]>("OpenPoint")
  .implement({
    fields: (t) => ({
      text: t.exposeString("text"),
      employeeId: t.exposeID("employeeId", { nullable: true }),
    }),
  })

type TodayShape = {
  date: string
  shift: string
  startsAt: number
  endsAt: number
  holiday: string | null
  isFree: boolean
  day: service.AttendanceDay | null
}
const Today = builder.objectRef<TodayShape>("MyToday").implement({
  fields: (t) => ({
    date: t.expose("date", {
      type: "Day",
      description: "The working day that is on now.",
    }),
    shift: t.exposeString("shift"),
    startsAt: t.exposeInt("startsAt", { description: "Minutes after midnight." }),
    endsAt: t.exposeInt("endsAt"),
    holiday: t.exposeString("holiday", { nullable: true }),
    isFree: t.exposeBoolean("isFree"),
    day: t.expose("day", { type: AttendanceDay, nullable: true }),
  }),
})

type WaitingShape = Awaited<ReturnType<typeof service.listWaitingCorrections>>[number]
const WaitingCorrection = builder.objectRef<WaitingShape>("WaitingCorrection").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    date: t.expose("date", { type: "Day" }),
    cameAt: t.expose("cameAt", { type: "DateTime", nullable: true }),
    leftAt: t.expose("leftAt", { type: "DateTime", nullable: true }),
    reason: t.exposeString("reason"),
  }),
})

const CorrectionInput = builder.inputType("CorrectionInput", {
  fields: (t) => ({
    date: t.field({ type: "Day", required: true }),
    cameAt: t.int({ description: "Minutes after midnight. Empty for not there." }),
    leftAt: t.int(),
    reason: t.string({ required: true }),
  }),
})
const CorrectionStatus = builder.enumType("CorrectionStatus", {
  values: ["approval", "approved", "stopped"] as const,
})
const PunchInput = builder.inputType("PunchInput", {
  fields: (t) => ({
    code: t.string({ required: true }),
    date: t.field({ type: "Day", required: true }),
    time: t.int({ required: true }),
  }),
})
const ImportResult = builder
  .objectRef<Awaited<ReturnType<typeof service.importPunches>>>("ImportResult")
  .implement({
    fields: (t) => ({
      added: t.exposeInt("added"),
      known: t.exposeInt("known"),
      unknownCodes: t.exposeStringList("unknownCodes"),
    }),
  })

async function monthOf(
  workspace: Workspace,
  employee: Parameters<typeof service.loadMonth>[1][number],
  month: string
) {
  const months = await service.loadMonth(workspace, [employee], month)
  const closed = (await findClosing(workspace, month)) !== null
  return { ...months.get(employee.id)!, closed }
}

builder.queryFields((t) => ({
  attendanceSheet: t.field({
    type: Sheet,
    description: "A month of everyone, some people at a time.",
    extensions: allow("attendance.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      month: t.arg.string({ required: true }),
      after: t.arg.string(),
      search: t.arg.string(),
    },
    resolve: async (_, { month, after, search }, context) => {
      const workspace = inside(context)
      const chosen = check(monthSchema, month)
      const page = await listEmployees(workspace, {
        first: 25,
        after,
        search,
        workedIn: chosen,
      })
      const months = await service.loadMonth(workspace, page.rows, chosen)
      return {
        rows: page.rows.map((row) => ({ ...row, ...months.get(row.id)! })),
        total: page.total,
        nextCursor: page.nextCursor,
        closed: (await findClosing(workspace, chosen)) !== null,
      }
    },
  }),
  employeeAttendance: t.field({
    type: Month,
    extensions: allow("attendance.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      employeeId: t.arg.id({ required: true }),
      month: t.arg.string({ required: true }),
    },
    resolve: async (_, { employeeId, month }, context) => {
      const workspace = inside(context)
      const employee = await getEmployee(workspace, check(id, employeeId))
      return monthOf(workspace, employee, check(monthSchema, month))
    },
  }),
  attendanceOpenPoints: t.field({
    type: [OpenPoint],
    description: "What has to be done before the month can be closed.",
    extensions: allow("attendanceMonth.add"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      month: t.arg.string({ required: true }),
    },
    resolve: (_, { month }, context) =>
      service.findOpenPoints(inside(context), check(monthSchema, month)),
  }),
  myAttendance: t.field({
    type: Month,
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      month: t.arg.string({ required: true }),
    },
    resolve: async (_, { month }, context) => {
      const workspace = inside(context)
      return monthOf(workspace, await requireMe(workspace), check(monthSchema, month))
    },
  }),
  myToday: t.field({
    type: Today,
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: async (_, _args, context) => {
      const workspace = inside(context)
      const me = await requireMe(workspace)
      const calendarDay = todayInIndia()
      const before = addDays(calendarDay, -1)
      const calendar = await loadCalendar(workspace, [me.id], before, calendarDay)
      // In the early morning a night shift still belongs to the day it began.
      const today =
        new Date() < calendar.windowOf(me.id, calendarDay).begins ? before : calendarDay
      const { days } = await monthOf(workspace, me, today.slice(0, 7))
      const shift = calendar.shiftOf(me.id, today)
      return {
        date: today,
        shift: shift.name,
        startsAt: shift.startsAt,
        endsAt: shift.endsAt,
        holiday: calendar.holidayOf(me.id, today),
        isFree: calendar.isFree(me.id, today),
        day: days.find((day) => day.date === today) ?? null,
      }
    },
  }),
  myCorrections: t.field({
    type: [WaitingCorrection],
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: async (_, _args, context) => {
      const workspace = inside(context)
      return service.listWaitingCorrections(workspace, (await requireMe(workspace)).id)
    },
  }),
}))

const toCorrection = (values: typeof CorrectionInput.$inferInput) =>
  check(correctionSchema, {
    ...values,
    cameAt: values.cameAt ?? null,
    leftAt: values.leftAt ?? null,
  })

builder.mutationFields((t) => ({
  checkIn: t.boolean({
    description: "Notes the time now. The first of a day is coming, the last is going.",
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: async (_, _args, context) => {
      const workspace = inside(context)
      await service.checkIn(workspace, await requireMe(workspace))
      return true
    },
  }),
  askForCorrection: t.field({
    type: CorrectionStatus,
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      values: t.arg({ type: CorrectionInput, required: true }),
    },
    resolve: async (_, { values }, context) => {
      const workspace = inside(context)
      const me = await requireMe(workspace)
      return service.correctDay(workspace, me.id, toCorrection(values))
    },
  }),
  withdrawCorrection: t.boolean({
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.withdrawCorrection(inside(context), check(id, args.id))
      return true
    },
  }),
  correctAttendance: t.field({
    type: CorrectionStatus,
    description: "HR corrects a day of somebody else.",
    extensions: allow("attendance.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      employeeId: t.arg.id({ required: true }),
      values: t.arg({ type: CorrectionInput, required: true }),
    },
    resolve: (_, { employeeId, values }, context) =>
      service.correctDay(inside(context), check(id, employeeId), toCorrection(values)),
  }),
  importPunches: t.field({
    type: ImportResult,
    description: "Lines of a file from a check-in device, some hundred at a time.",
    extensions: allow("attendance.add"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      rows: t.arg({ type: [PunchInput], required: true }),
      isFirst: t.arg.boolean({ required: true }),
    },
    resolve: (_, { rows, isFirst }, context) =>
      service.importPunches(
        inside(context),
        check(z.array(punchRowSchema).max(PUNCHES_AT_ONCE), rows),
        isFirst
      ),
  }),
  closeAttendance: t.boolean({
    extensions: allow("attendanceMonth.add"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      month: t.arg.string({ required: true }),
    },
    resolve: async (_, { month }, context) => {
      await service.closeMonth(inside(context), check(monthSchema, month))
      return true
    },
  }),
  reopenAttendance: t.boolean({
    extensions: allow("attendanceMonth.edit", { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      month: t.arg.string({ required: true }),
      reason: t.arg.string({ required: true }),
    },
    resolve: async (_, args, context) => {
      const { month, reason } = check(
        z.object({
          month: monthSchema,
          reason: z.string().trim().min(3, "Say why.").max(300),
        }),
        args
      )
      await service.reopenMonth(inside(context), month, reason)
      return true
    },
  }),
}))
