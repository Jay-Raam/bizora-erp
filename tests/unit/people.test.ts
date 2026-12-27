import { describe, expect, it } from "vitest"
import {
  clockOf,
  formatClock,
  formatLength,
  momentOf,
  parseClock,
} from "@/shared/people/clock"
import { dayKind } from "@/shared/people/day"
import { readPunchFile } from "@/shared/people/punch-file"
import { shiftSchema } from "@/shared/people/people.schema"
import { employeeStatus } from "@/shared/people/status"
import { parseDays } from "@/shared/people/typed-days"
import {
  dayBegins,
  dayEnds,
  workOutDay,
  type DayFacts,
  type ShiftTimes,
} from "@/server/modules/attendance/day.rules"
import { carriedOver, grantsDue } from "@/server/modules/leave/leave.rules"

const DAY = "2026-12-23"
const GENERAL: ShiftTimes = {
  startsAt: 570,
  endsAt: 1110,
  breakMinutes: 60,
  graceMinutes: 10,
  fullDayMinutes: 450,
  halfDayMinutes: 225,
  offDays: [0],
}
const NIGHT: ShiftTimes = {
  ...GENERAL,
  startsAt: 1320,
  endsAt: 360,
  fullDayMinutes: 400,
  halfDayMinutes: 200,
}
const at = (clock: string, date = DAY) => momentOf(date, parseClock(clock)!)

const work = (more: Partial<DayFacts> = {}) => {
  const day = workOutDay({
    date: DAY,
    shift: GENERAL,
    isHoliday: false,
    paidLeave: 0,
    unpaidLeave: 0,
    punches: [],
    correction: null,
    isOver: true,
    ...more,
  })
  const { present, paidLeave, unpaidLeave, holiday, off, absent } = day
  expect(present + paidLeave + unpaidLeave + holiday + off + absent).toBe(2)
  return { ...day, kind: dayKind(day) }
}

describe("times", () => {
  it("are Indian times wherever the server is", () => {
    expect(at("09:30").toISOString()).toBe("2026-12-23T04:00:00.000Z")
    expect(clockOf("2026-12-23T04:00:00.000Z")).toBe(570)
    expect(clockOf("2026-12-23T20:00:00.000Z")).toBe(90)
  })
  it("reads and writes them", () => {
    expect(parseClock("9:05")).toBe(545)
    for (const text of ["24:00", "9:60", "nine", ""]) expect(parseClock(text)).toBeNull()
    expect([
      formatClock(0),
      formatClock(750),
      formatLength(465),
      formatLength(60),
    ]).toEqual(["12:00 am", "12:30 pm", "7 h 45 min", "1 h"])
  })
})

describe("one working day", () => {
  it("is present, late, half or absent by the hours worked", () => {
    expect(work({ punches: [at("09:35"), at("18:30")] })).toMatchObject({
      kind: "present",
      workedMinutes: 475,
      lateMinutes: 0,
    })
    expect(work({ punches: [at("09:41"), at("18:30")] })).toMatchObject({
      kind: "late",
      lateMinutes: 11,
      present: 2,
    })
    expect(work({ punches: [at("09:30"), at("13:30")] })).toMatchObject({
      kind: "half",
      present: 1,
      absent: 1,
    })
    expect(work({ punches: [at("09:30"), at("11:00")] })).toMatchObject({
      kind: "absent",
      workedMinutes: 90,
    })
    expect(work()).toMatchObject({ kind: "absent" })
  })
  it("counts from the first to the last check-in", () => {
    const punches = ["09:30", "12:00", "13:00", "18:30"].map((clock) => at(clock))
    expect(work({ punches })).toMatchObject({ workedMinutes: 480, overtimeMinutes: 0 })
  })
  it("counts overtime from half an hour on", () => {
    expect(work({ punches: [at("09:30"), at("18:59")] }).overtimeMinutes).toBe(0)
    expect(work({ punches: [at("09:30"), at("19:30")] }).overtimeMinutes).toBe(60)
  })
  it("cannot be judged without a check-out, until it is corrected", () => {
    const punches = [at("09:30")]
    expect(work({ punches }).kind).toBe("missing")
    expect(work({ punches, isOver: false }).kind).toBe("open")
    const correction = { cameAt: at("09:30"), leftAt: at("18:30") }
    expect(work({ punches, correction }).kind).toBe("present")
    expect(work({ punches, correction: { cameAt: null, leftAt: null } }).kind).toBe(
      "absent"
    )
  })
  it("mixes half a day of leave with half a day of work", () => {
    expect(work({ paidLeave: 1, punches: [at("14:00"), at("18:30")] })).toMatchObject({
      kind: "half",
      present: 1,
      paidLeave: 1,
      absent: 0,
      lateMinutes: 0,
    })
    expect(work({ paidLeave: 1 })).toMatchObject({ paidLeave: 1, absent: 1 })
    expect(work({ paidLeave: 2 })).toMatchObject({ kind: "leave", paidLeave: 2 })
    expect(work({ unpaidLeave: 2 })).toMatchObject({
      kind: "leave",
      unpaidLeave: 2,
      paidLeave: 0,
    })
  })
  it("needs no work on holidays and days off, and counts all work there as overtime", () => {
    expect(work({ isHoliday: true })).toMatchObject({
      kind: "holiday",
      holiday: 2,
      absent: 0,
    })
    expect(work({ date: "2026-12-27" })).toMatchObject({ kind: "off", off: 2 })
    const punches = [at("10:00", "2026-12-27"), at("14:00", "2026-12-27")]
    expect(work({ date: "2026-12-27", punches })).toMatchObject({
      kind: "off",
      overtimeMinutes: 240,
    })
  })
  it("keeps a night shift together, over midnight", () => {
    const [begins, ends] = [dayBegins(DAY, NIGHT), dayEnds(DAY, NIGHT)]
    const [came, left] = [at("21:55"), at("06:05", "2026-12-24")]
    for (const punch of [came, left]) {
      expect(punch >= begins).toBe(true)
      expect(punch < ends).toBe(true)
    }
    expect(work({ shift: NIGHT, punches: [came, left] })).toMatchObject({
      kind: "present",
      workedMinutes: 430,
    })
  })
  it("gives each check-in to exactly one day, also when the shift changes", () => {
    expect(dayEnds(DAY, NIGHT)).toEqual(dayBegins("2026-12-24", NIGHT))
    expect(dayEnds(DAY, GENERAL)).toEqual(dayBegins("2026-12-24", GENERAL))
  })
})

describe("leave", () => {
  const yearly = { paid: true, perYear: 24, given: "yearly" as const }
  const monthly = { paid: true, perYear: 25, given: "monthly" as const }
  const person = (joinedOn: string, lastDay: string | null = null) => ({
    joinedOn,
    lastDay,
  })
  const add = (grants: { halfDays: number }[]) =>
    grants.reduce((sum, grant) => sum + grant.halfDays, 0)

  it("is given once a year, and in part to who joins later", () => {
    expect(grantsDue(yearly, person("2020-01-01"), DAY)).toEqual([
      { period: "2026", halfDays: 24 },
    ])
    expect(add(grantsDue(yearly, person("2026-07-15"), DAY))).toBe(12)
    expect(add(grantsDue(yearly, person("2026-07-16"), DAY))).toBe(10)
    expect(grantsDue(yearly, person("2026-12-20"), DAY)).toEqual([])
  })
  it("is given month by month, and adds up to the whole year", () => {
    const all = grantsDue(monthly, person("2020-01-01"), "2026-12-01")
    expect(all).toHaveLength(12)
    expect(add(all)).toBe(25)
    expect(
      grantsDue(monthly, person("2020-01-01"), "2026-03-31").map((grant) => grant.period)
    ).toEqual(["2026-01", "2026-02", "2026-03"])
  })
  it("is not given before the first or after the last day, nor for unpaid leave", () => {
    expect(grantsDue(yearly, person("2027-01-01"), DAY)).toEqual([])
    expect(grantsDue(yearly, person("2020-01-01", "2026-12-22"), DAY)).toEqual([])
    expect(grantsDue({ ...yearly, paid: false }, person("2020-01-01"), DAY)).toEqual([])
  })
  it("goes along into the next year up to the limit", () => {
    expect([carriedOver(70, 60), carriedOver(5, 60), carriedOver(-3, 60)]).toEqual([
      60, 5, 0,
    ])
  })
  it("reads whole and half days", () => {
    expect([parseDays("12"), parseDays("12.5"), parseDays("0.5")]).toEqual([24, 25, 1])
    for (const text of ["1.25", "-1", "x"]) expect(parseDays(text)).toBeNull()
  })
})

describe("files from a device", () => {
  it("understands the usual columns and formats", () => {
    expect(
      readPunchFile(
        '\uFEFFEmp Code,Name,Date,Time\r\nCHN-001,"Divya",23/12/2026,09:31:12\r\n'
      )
    ).toEqual([{ code: "CHN-001", date: DAY, time: 571 }])
    expect(readPunchFile("EmployeeCode;DateTime\n7;2026-12-23 6:05 PM")).toEqual([
      { code: "7", date: DAY, time: 1085 },
    ])
  })
  it("names the line it cannot read", () => {
    expect(() => readPunchFile("Code,Date,Time\n1,31/02/2026,09:00")).toThrow(/Line 2/)
    expect(() =>
      readPunchFile("Code,Date,Time\n1,23/12/2026,09:00\n1,23/12/2026,25:00")
    ).toThrow(/Line 3/)
    expect(() => readPunchFile("a,b\n1,2")).toThrow(/first line/)
    expect(() => readPunchFile("")).toThrow(/first line/)
  })
})

it("knows where somebody stands from the dates alone", () => {
  const base = { joinedOn: "2026-01-01", confirmedOn: "2026-01-01", lastDay: null }
  expect(employeeStatus(base, DAY)).toBe("active")
  expect(employeeStatus({ ...base, confirmedOn: null }, DAY)).toBe("probation")
  expect(employeeStatus({ ...base, lastDay: DAY }, DAY)).toBe("notice")
  expect(employeeStatus({ ...base, lastDay: "2026-12-22" }, DAY)).toBe("left")
  expect(employeeStatus({ ...base, joinedOn: "2027-01-01" }, DAY)).toBe("upcoming")
})

it("refuses shifts that cannot work", () => {
  const shift = { ...GENERAL, name: "Day" }
  expect(shiftSchema.safeParse(shift).success).toBe(true)
  expect(shiftSchema.safeParse({ ...NIGHT, name: "Night" }).success).toBe(true)
  for (const wrong of [
    { endsAt: 570 },
    { fullDayMinutes: 481 },
    { halfDayMinutes: 450 },
    { offDays: [0, 1, 2, 3, 4, 5, 6] },
  ])
    expect(
      shiftSchema.safeParse({ ...shift, ...wrong }).success,
      JSON.stringify(wrong)
    ).toBe(false)
})
