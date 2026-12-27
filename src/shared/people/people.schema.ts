import { z } from "zod"
import { addDays, addMonths, daysBetween, todayInIndia } from "../dates"
import { optionalDays, wholeNumberText } from "./typed-days"
import { clockText } from "./clock"

const day = z.iso.date("Choose a date.")
const optionalDay = z.union([z.literal("").transform(() => null), day]).nullable()
const text = (most: number) =>
  z.string().trim().max(most, `Use ${most} characters at most.`)
const name = (what: string) => text(80).min(2, `Enter ${what}.`)

/** Where someone works, and as what. */
const postingFields = {
  branchId: z.uuid("Choose a branch."),
  departmentId: z.uuid().nullable(),
  jobTitle: name("the job title"),
  managerId: z.uuid().nullable(),
}

const personFields = {
  name: name("the name"),
  email: z.union([z.literal(""), z.email("Enter a full email address.").toLowerCase()]),
  phone: text(20),
  address: text(300),
  birthDate: optionalDay,
  emergencyName: text(80),
  emergencyPhone: text(20),
}

export const newEmployeeSchema = z
  .object({
    ...personFields,
    ...postingFields,
    /** Left empty, the next number of the branch is used. */
    code: text(20),
    joinedOn: day.refine(
      (date) => date <= addMonths(todayInIndia(), 6),
      "Use a date within six months."
    ),
    probationUntil: optionalDay,
  })
  .refine(
    (employee) => !employee.probationUntil || employee.probationUntil > employee.joinedOn,
    {
      path: ["probationUntil"],
      message: "This has to be after the first day.",
    }
  )
  .refine(
    (employee) =>
      !employee.birthDate || employee.birthDate < addMonths(employee.joinedOn, -14 * 12),
    {
      path: ["birthDate"],
      message: "Nobody under 14 may work. Check this date.",
    }
  )
export type NewEmployeeValues = z.output<typeof newEmployeeSchema>
export type NewEmployeeInput = z.input<typeof newEmployeeSchema>

export const personSchema = z.object(personFields)
export type PersonValues = z.output<typeof personSchema>
export type PersonInput = z.input<typeof personSchema>

export const moveSchema = z.object({ ...postingFields, startsOn: day })
export type MoveValues = z.output<typeof moveSchema>
export type MoveInput = z.input<typeof moveSchema>

export const leavingSchema = z
  .object({ resignedOn: day, lastDay: day })
  .refine((values) => values.lastDay >= values.resignedOn, {
    path: ["lastDay"],
    message: "The last day cannot be before the notice.",
  })
export type LeavingValues = z.infer<typeof leavingSchema>

// ---------- Leave ----------

const MOST_DAYS = 180

export const leaveSchema = z
  .object({
    leaveTypeId: z.uuid("Choose the kind of leave."),
    from: day,
    to: day,
    /** Half a day is only possible for a single day. */
    part: z.enum(["whole", "first", "second"]),
    reason: text(300).min(3, "Say why, in a few words."),
  })
  .superRefine((leave, context) => {
    const refuse = (path: string, message: string) =>
      context.addIssue({ code: "custom", path: [path], message })
    if (leave.to < leave.from) refuse("to", "The last day cannot be before the first.")
    else if (daysBetween(leave.from, leave.to) >= MOST_DAYS)
      refuse("to", `${MOST_DAYS} days at most in one request.`)
    if (leave.part !== "whole" && leave.from !== leave.to)
      refuse("part", "Half a day is possible for one day only.")
  })
export type LeaveValues = z.infer<typeof leaveSchema>

export const leaveTypeSchema = z.object({
  name: name("a name"),
  paid: z.boolean(),
  perYear: z.number().int().min(0).max(730),
  given: z.enum(["yearly", "monthly"]),
  carryMax: z.number().int().min(0).max(730),
})
export type LeaveTypeValues = z.infer<typeof leaveTypeSchema>
export const leaveTypeFormSchema = z
  .object({
    name: z.string(),
    paid: z.boolean(),
    perYear: optionalDays,
    given: z.enum(["yearly", "monthly"]),
    carryMax: optionalDays,
  })
  .pipe(leaveTypeSchema)
export type LeaveTypeInput = z.input<typeof leaveTypeFormSchema>

// ---------- Attendance ----------

const minutes = z.number().int().min(0).max(1439)

/** The times of one day as they really were. Without times the person was not there. */
export const correctionSchema = z
  .object({
    date: day.refine((date) => date <= todayInIndia(), "This day is still to come."),
    cameAt: minutes.nullable(),
    leftAt: minutes.nullable(),
    reason: text(300).min(3, "Say why, in a few words."),
  })
  .refine((correction) => (correction.cameAt === null) === (correction.leftAt === null), {
    path: ["leftAt"],
    message: "Enter both times.",
  })
export type CorrectionValues = z.infer<typeof correctionSchema>

export const shiftSchema = z
  .object({
    name: name("a name"),
    startsAt: minutes,
    endsAt: minutes,
    breakMinutes: z.number().int().min(0).max(240, "4 hours at most."),
    graceMinutes: z.number().int().min(0).max(120, "2 hours at most."),
    fullDayMinutes: z.number().int().min(1, "Enter the minutes.").max(960),
    halfDayMinutes: z.number().int().min(1, "Enter the minutes.").max(960),
    offDays: z
      .array(z.number().int().min(0).max(6))
      .max(6, "At least one day has to be a working day."),
  })
  .superRefine((shift, context) => {
    const refuse = (path: string, message: string) =>
      context.addIssue({ code: "custom", path: [path], message })
    const length = (shift.endsAt - shift.startsAt + 1440) % 1440
    if (length < 60 || length > 960) refuse("endsAt", "A shift lasts from 1 to 16 hours.")
    else if (shift.fullDayMinutes > length - shift.breakMinutes)
      refuse(
        "fullDayMinutes",
        `This shift has only ${length - shift.breakMinutes} minutes of work.`
      )
    if (shift.halfDayMinutes >= shift.fullDayMinutes)
      refuse("halfDayMinutes", "This has to be less than a full day.")
  })
export type ShiftValues = z.infer<typeof shiftSchema>
export const shiftFormSchema = z
  .object({
    name: z.string(),
    startsAt: clockText,
    endsAt: clockText,
    breakMinutes: wholeNumberText,
    graceMinutes: wholeNumberText,
    fullDayMinutes: wholeNumberText,
    halfDayMinutes: wholeNumberText,
    offDays: z.array(z.string()).transform((days) => days.map(Number).sort()),
  })
  .pipe(shiftSchema)
export type ShiftInput = z.input<typeof shiftFormSchema>

export const holidaySchema = z.object({
  date: day.refine((date) => date > addDays(todayInIndia(), -400), "Use a later date."),
  name: name("a name"),
  branchId: z.uuid().nullable(),
})
export type HolidayValues = z.output<typeof holidaySchema>
/** A select cannot be empty, so the form says "all" for every branch. */
export const holidayFormSchema = z
  .object({
    date: z.string(),
    name: z.string(),
    branchId: z.string().transform((id) => (id === "all" ? null : id)),
  })
  .pipe(holidaySchema)
export type HolidayInput = z.input<typeof holidayFormSchema>

/** One line of a file from a check-in device. */
export const punchRowSchema = z.object({
  code: z.string().trim().min(1).max(20),
  date: day,
  time: minutes,
})
export type PunchRow = z.infer<typeof punchRowSchema>
