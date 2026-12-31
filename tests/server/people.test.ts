import { beforeAll, describe, expect, it } from "vitest"
import { asSystem } from "@/server/modules/access/workspace"
import { endAccessOfLeavers } from "@/server/modules/employees/daily-work"
import { balancesOf, giveLeaveDue } from "@/server/modules/leave/balances.service"
import { addDays, addMonths, endOfMonth, startOfMonth } from "@/shared/dates"
import { momentOf } from "@/shared/people/clock"
import {
  asDatabaseUser,
  createOrganisation,
  forgetProof,
  join,
  superuser,
  TODAY,
  type Person,
  type TestOrganisation,
} from "./browser"

const ADD = `mutation($at: PlaceInput!, $values: NewEmployeeInput!) { addEmployee(at: $at, values: $values) }`
const EMPLOYEE = `query($at: PlaceInput!, $id: ID!) { employee(at: $at, id: $id) { name code status hasSignIn shift manager postings { startsOn branch jobTitle } tasks { id kind done } private { address birthDate } } }`
const LIST = `query($at: PlaceInput!, $view: EmployeeView) { employees(at: $at, view: $view) { rows { id name status } total } }`
const ME = `query($at: PlaceInput!) { myRecord(at: $at) { id name shift private { address } } }`
const MOVE = `mutation($at: PlaceInput!, $id: ID!, $values: MoveInput!) { moveEmployee(at: $at, id: $id, values: $values) }`
const CHANGE = `mutation($at: PlaceInput!, $id: ID!, $values: PersonInput!) { changePerson(at: $at, id: $id, values: $values) }`
const LEAVING = `mutation($at: PlaceInput!, $id: ID!, $values: LeavingInput) { setLeaving(at: $at, id: $id, values: $values) }`
const ASK = `mutation($at: PlaceInput!, $values: LeaveInput!) { askForLeave(at: $at, values: $values) { id status } }`
const ENTER = `mutation($at: PlaceInput!, $employeeId: ID!, $values: LeaveInput!) { enterLeave(at: $at, employeeId: $employeeId, values: $values) { id status } }`
const CANCEL = `mutation($at: PlaceInput!, $id: ID!) { cancelLeave(at: $at, id: $id) }`
const WITHDRAW = `mutation($at: PlaceInput!, $id: ID!) { withdrawLeave(at: $at, id: $id) }`
const MY_BALANCES = `query($at: PlaceInput!) { myLeaveBalances(at: $at) { leaveTypeId name given taken waiting left paid } }`
const BALANCES = `query($at: PlaceInput!, $employeeId: ID!) { leaveBalances(at: $at, employeeId: $employeeId) { name left taken } }`
const CHECK_IN = `mutation($at: PlaceInput!) { checkIn(at: $at) }`
const CORRECT = `mutation($at: PlaceInput!, $employeeId: ID!, $values: CorrectionInput!) { correctAttendance(at: $at, employeeId: $employeeId, values: $values) }`
const ASK_CORRECTION = `mutation($at: PlaceInput!, $values: CorrectionInput!) { askForCorrection(at: $at, values: $values) }`
const IMPORT = `mutation($at: PlaceInput!, $rows: [PunchInput!]!, $isFirst: Boolean!) { importPunches(at: $at, rows: $rows, isFirst: $isFirst) { added known unknownCodes } }`
const MONTH = `query($at: PlaceInput!, $employeeId: ID!, $month: String!) { employeeAttendance(at: $at, employeeId: $employeeId, month: $month) { closed totals { present leave absent lateDays missing overtimeMinutes } days { date kind workedMinutes } } }`
const SHEET = `query($at: PlaceInput!, $month: String!) { attendanceSheet(at: $at, month: $month) { total rows { name } } }`
const POINTS = `query($at: PlaceInput!, $month: String!) { attendanceOpenPoints(at: $at, month: $month) { text } }`
const CLOSE = `mutation($at: PlaceInput!, $month: String!) { closeAttendance(at: $at, month: $month) }`
const REOPEN = `mutation($at: PlaceInput!, $month: String!, $reason: String!) { reopenAttendance(at: $at, month: $month, reason: $reason) }`
const HOLIDAY = `mutation($at: PlaceInput!, $values: HolidayInput!) { addHoliday(at: $at, values: $values) }`
const DECIDE = `mutation($at: PlaceInput!, $id: ID!, $approve: Boolean!, $comment: String!) { decideApproval(at: $at, id: $id, approve: $approve, comment: $comment) }`

// Two months back, so that every day of it is over and has a year of its own around it.
const firstDay = startOfMonth(addMonths(TODAY, -2))
const month = firstDay.slice(0, 7)
const weekday = (date: string) => new Date(date).getUTCDay()
/** The first Monday of the month, or the day `days` after it. */
const monday = (days = 0) => {
  let date = firstDay
  while (weekday(date) !== 1) date = addDays(date, 1)
  return addDays(date, days)
}

let place: TestOrganisation
let hr: Person
let manager: Person
let divya: Person
let ids: { manager: string; divya: string; selvi: string }

const employee = (name: string, more: object = {}) => ({
  name,
  email: "",
  phone: "",
  address: "7 Lake Road",
  emergencyName: "",
  emergencyPhone: "",
  branchId: place.branchId("chennai"),
  jobTitle: "Assistant",
  code: "",
  joinedOn: "2020-01-01",
  ...more,
})
const THIS_YEAR = Number(TODAY.slice(0, 4))
/** The year of the finished month. In January and February that is the last one. */
const YEAR = Number(month.slice(0, 4))

const findOrgId = async () => {
  let id = ""
  await superuser(async (client) => {
    const { rows } = await client.query(`select id from organisations where slug = $1`, [
      place.slug,
    ])
    id = rows[0].id
  })
  return id
}

/** Somebody who had leave last year as well, as if the company had used the app then. */
async function add(name: string, more: object = {}) {
  const id = await hr.browser.do<string>(ADD, {
    at: place.at,
    values: employee(name, more),
  })
  const orgId = await findOrgId()
  await superuser((client) =>
    client.query(
      `insert into leave_entries (org_id, employee_id, leave_type_id, year, kind, half_days, period)
       select org_id, $2, id, $3, 'given', 24, 'last year' from leave_types
       where org_id = $1 and name in ('Casual leave', 'Sick leave')`,
      [orgId, id, THIS_YEAR - 1]
    )
  )
  return id
}
/** What the pages show for this year, for any year. */
const balanceIn = async (employeeId: string, name: string, year = YEAR) =>
  asSystem(await findOrgId(), async (workspace) =>
    (await balancesOf(workspace, [employeeId], year))
      .get(employeeId)!
      .find((entry) => entry.name === name)!
  )
const send = (person: Person, query: string, variables: object = {}) =>
  person.browser.send(query, { at: place.at, ...variables })

type Balance = {
  leaveTypeId: string
  name: string
  given: number
  taken: number
  waiting: number
  left: number
}
const balanceOf = async (person: Person, name: string) =>
  (await person.browser.do<Balance[]>(MY_BALANCES, { at: place.at })).find(
    (entry) => entry.name === name
  )!
const leave = async (name: string, from: string, to = from, part = "whole") => ({
  leaveTypeId: (await balanceOf(divya, name)).leaveTypeId,
  from,
  to,
  part,
  reason: "Family visit",
})

async function waitingFor(title: string): Promise<string> {
  let id = ""
  await superuser(async (client) => {
    const { rows } = await client.query(
      `select r.id from approval_requests r join organisations o on o.id = r.org_id
       where o.slug = $1 and r.status = 'waiting' and r.title like $2 order by r.id desc limit 1`,
      [place.slug, `%${title}%`]
    )
    id = rows[0]?.id
  })
  return id
}
const decide = async (person: Person, title: string, approve = true) =>
  send(person, DECIDE, { id: await waitingFor(title), approve, comment: "Checked" })

beforeAll(async () => {
  place = await createOrganisation("People Test")
  hr = await join(place, "HR")
  manager = await join(place, "Employee", "chennai", "Mani Manager")
  divya = await join(place, "Employee", "chennai", "Divya K")
  const managerId = await add("Mani Manager", { email: manager.email })
  ids = {
    manager: managerId,
    divya: await add("Divya K", {
      email: divya.email,
      managerId,
      birthDate: "1995-04-02",
    }),
    selvi: await add("Selvi P", { branchId: place.branchId("madurai") }),
  }
})

describe("employee records", () => {
  it("numbers people by branch and connects them with their sign-in", async () => {
    const found = await hr.browser.do<Record<string, unknown>>(EMPLOYEE, {
      at: place.at,
      id: ids.divya,
    })
    expect(found).toMatchObject({
      code: "CHN-002",
      status: "active",
      hasSignIn: true,
      shift: "General",
      manager: "Mani Manager",
    })
    expect((found.tasks as unknown[]).length).toBeGreaterThan(3)
    expect(await divya.browser.do(ME, { at: place.at })).toMatchObject({
      id: ids.divya,
      private: { address: "7 Lake Road" },
    })
  })

  it("gives every person a number of their own, also when several are added at once", async () => {
    const other = await createOrganisation("Fast Growing")
    const replies = await Promise.all(
      ["One", "Two", "Three", "Four"].map((name) =>
        other.owner.browser.send(ADD, {
          at: other.at,
          values: employee(`Batch ${name}`, { branchId: other.branchId("chennai") }),
        })
      )
    )
    expect(replies.map((reply) => reply.error)).toEqual(Array(4).fill(undefined))
    const { rows } = await other.owner.browser.do<{ rows: { code: string }[] }>(
      `query($at: PlaceInput!) { employees(at: $at) { rows { code } } }`,
      { at: other.at }
    )
    expect(rows.map((row) => row.code).sort()).toEqual([
      "CHN-001",
      "CHN-002",
      "CHN-003",
      "CHN-004",
    ])
  })

  it("connects somebody who is invited only after HR added them", async () => {
    const { register, INVITE } = await import("./browser")
    const late = await register("Late Latha")
    const id = await add("Late Latha", { email: late.email.toUpperCase() })
    await place.owner.browser.do(INVITE, {
      at: place.at,
      email: late.email,
      roleId: place.roleId("Employee"),
      branchId: place.branchId("chennai"),
    })
    const [invite] = await late.browser.do<{ id: string }[]>(`query { myInvites { id } }`)
    await late.browser.do(`mutation($id: ID!) { acceptInvite(id: $id) }`, {
      id: invite.id,
    })
    expect(await late.browser.do(ME, { at: place.at })).toMatchObject({ id })
  })

  it("shows private details to HR and the person, and to nobody else", async () => {
    const viewer = await join(place, "Viewer")
    expect(
      await viewer.browser.do(EMPLOYEE, { at: place.at, id: ids.divya })
    ).toMatchObject({ private: null, tasks: [] })
    // Colleagues without a right see no list and no record at all.
    for (const [query, variables] of [
      [LIST, {}],
      [EMPLOYEE, { id: ids.manager }],
      [MONTH, { employeeId: ids.manager, month }],
      [BALANCES, { employeeId: ids.manager }],
      [SHEET, { month }],
      [ENTER, { employeeId: ids.manager, values: await leave("Casual leave", monday()) }],
      [
        CORRECT,
        { employeeId: ids.manager, values: { date: monday(), reason: "No way" } },
      ],
    ] as const)
      expect((await send(divya, query, variables)).error?.code).toBe("NOT_ALLOWED")
    expect(
      (await send(viewer, MONTH, { employeeId: ids.divya, month })).error?.code
    ).toBe("NOT_ALLOWED")
    const stranger = await createOrganisation("Strangers")
    const reply = await stranger.owner.browser.send(EMPLOYEE, {
      at: stranger.at,
      id: ids.divya,
    })
    expect(reply.error?.code).toBe("NOT_FOUND")
  })

  it("keeps private values out of the history", async () => {
    await hr.browser.do(CHANGE, {
      at: place.at,
      id: ids.selvi,
      values: {
        name: "Selvi P",
        email: "",
        phone: "98400",
        address: "Secret Street 9",
        birthDate: "1990-01-01",
        emergencyName: "",
        emergencyPhone: "",
      },
    })
    await superuser(async (client) => {
      const { rows } = await client.query(
        `select changes::text as text from audit_log where action = 'employee.changed' and entity_id = $1`,
        [ids.selvi]
      )
      expect(rows[0].text).toContain("98400")
      expect(rows[0].text).not.toMatch(/Secret|1990/)
    })
  })

  it("keeps HR of one branch inside the branch", async () => {
    const local = await join(place, "HR", "madurai")
    const list = await local.browser.do<{ rows: { name: string }[] }>(LIST, {
      at: place.at,
    })
    expect(list.rows.map((row) => row.name)).toEqual(["Selvi P"])
    expect((await send(local, EMPLOYEE, { id: ids.divya })).error?.code).toBe("NOT_FOUND")
    expect(
      (await send(local, ADD, { values: employee("Wrong Place") })).error?.code
    ).toBe("NOT_ALLOWED")
    // A file with a code of another branch adds nothing there.
    const rows = [{ code: "CHN-002", date: monday(10), time: 600 }]
    expect(await local.browser.do(IMPORT, { at: place.at, rows, isFirst: true })).toEqual(
      {
        added: 0,
        known: 0,
        unknownCodes: ["CHN-002"],
      }
    )
    // Closing is for the whole organisation, and so are shifts and holidays.
    expect((await send(local, CLOSE, { month })).error?.code).toBe("NOT_ALLOWED")
    expect(
      (await send(local, HOLIDAY, { values: { date: TODAY, name: "Own" } })).error?.code
    ).toBe("NOT_ALLOWED")
  })

  it("remembers where somebody worked, and refuses circles", async () => {
    const id = await add("Moving Mohan", { managerId: ids.divya })
    const move = (values: object) =>
      send(hr, MOVE, {
        id,
        values: {
          branchId: place.branchId("madurai"),
          jobTitle: "Lead",
          startsOn: TODAY,
          managerId: ids.divya,
          ...values,
        },
      })
    expect((await move({ startsOn: addDays(TODAY, 1) })).error?.field).toBe("startsOn")
    expect((await move({ managerId: id })).error?.field).toBe("managerId")
    expect((await move({})).error).toBeUndefined()
    const circle = await send(hr, MOVE, {
      id: ids.divya,
      values: {
        branchId: place.branchId("chennai"),
        jobTitle: "Assistant",
        startsOn: TODAY,
        managerId: id,
      },
    })
    expect(circle.error?.message).toContain("already reports to them")
    const { postings } = await hr.browser.do<{ postings: object[] }>(EMPLOYEE, {
      at: place.at,
      id,
    })
    expect(postings).toMatchObject([
      { startsOn: TODAY, branch: "Madurai", jobTitle: "Lead" },
      { startsOn: "2020-01-01", branch: "Chennai" },
    ])
  })

  it("ends the access of somebody who has left, but not of an owner", async () => {
    const leaver = await join(place, "Employee", "chennai", "Leaving Leela")
    const id = await add("Leaving Leela", { email: leaver.email })
    await hr.browser.do(LEAVING, {
      at: place.at,
      id,
      values: { resignedOn: addDays(TODAY, -5), lastDay: addDays(TODAY, -1) },
    })
    expect((await send(leaver, CHECK_IN)).error?.code).toBe("NOT_ALLOWED")
    let orgId = ""
    await superuser(async (client) => {
      orgId = (
        await client.query(`select id from organisations where slug = $1`, [place.slug])
      ).rows[0].id
    })
    await asSystem(orgId, endAccessOfLeavers)
    expect((await send(leaver, ME)).error?.code).toBe("NOT_FOUND")
    expect((await send(divya, ME)).error).toBeUndefined()
    const left = await hr.browser.do<{ rows: { id: string }[] }>(LIST, {
      at: place.at,
      view: "left",
    })
    expect(left.rows.map((row) => row.id)).toEqual([id])
  })
})

describe("leave", () => {
  const nextWeek = () => {
    let date = addDays(TODAY, 7)
    while (weekday(date) !== 1) date = addDays(date, 1)
    return date
  }

  it("waits for the manager, and nobody can decide their own", async () => {
    const asked = await send(divya, ASK, {
      values: await leave("Casual leave", monday(), monday(1)),
    })
    expect(asked.data?.askForLeave).toMatchObject({ status: "approval" })
    expect(await balanceIn(ids.divya, "Casual leave")).toMatchObject({
      given: 24,
      waiting: 4,
      left: 20,
    })
    expect((await decide(divya, "Casual leave of Divya")).error?.code).toBe("NOT_ALLOWED")
    expect((await decide(manager, "Casual leave of Divya")).error).toBeUndefined()
    expect(await balanceIn(ids.divya, "Casual leave")).toMatchObject({
      taken: 4,
      waiting: 0,
      left: 20,
    })
  })

  it("goes to an owner when there is no manager with a sign-in", async () => {
    const asked = await send(manager, ASK, {
      values: await leave("Casual leave", monday(2)),
    })
    expect(asked.data?.askForLeave).toMatchObject({ status: "approval" })
    expect((await decide(divya, "Casual leave of Mani")).error?.code).toBe("NOT_ALLOWED")
    expect(
      (await decide(place.owner, "Casual leave of Mani", false)).error
    ).toBeUndefined()
    expect(await balanceIn(ids.manager, "Casual leave")).toMatchObject({
      taken: 0,
      left: 24,
    })
  })

  it("plans leave of next year, and tells the manager what will be left then", async () => {
    let day = `${Number(TODAY.slice(0, 4)) + 1}-02-01`
    while (weekday(day) !== 1) day = addDays(day, 1)
    const asked = await send(divya, ASK, {
      values: await leave("Casual leave", day, addDays(day, 1)),
    })
    expect(asked.error).toBeUndefined()
    const DETAIL = `query($at: PlaceInput!, $id: ID!) { approval(at: $at, id: $id) { details { label value } } }`
    const { details } = await manager.browser.do<{
      details: { label: string; value: string }[]
    }>(DETAIL, { at: place.at, id: await waitingFor("Casual leave of Divya") })
    expect(details).toContainEqual({
      label: "Casual leave left afterwards",
      value: "10 days",
    })
    const { id } = asked.data!.askForLeave as { id: string }
    await divya.browser.do(WITHDRAW, { at: place.at, id })
  })

  it("does not count Sundays and holidays, and allows half days", async () => {
    const friday = monday(4)
    await hr.browser.do(HOLIDAY, {
      at: place.at,
      values: { date: friday, name: "Local festival" },
    })
    // Friday is the holiday and Sunday is off, which leaves Saturday.
    const entered = await send(hr, ENTER, {
      employeeId: ids.selvi,
      values: await leave("Sick leave", friday, monday(6)),
    })
    expect(entered.data?.enterLeave).toMatchObject({ status: "approved" })
    const half = await send(hr, ENTER, {
      employeeId: ids.selvi,
      values: await leave("Sick leave", monday(), monday(), "first"),
    })
    expect(half.error).toBeUndefined()
    expect((await balanceIn(ids.selvi, "Sick leave")).taken).toBe(3)
    const none = await send(hr, ENTER, {
      employeeId: ids.selvi,
      values: await leave("Sick leave", friday),
    })
    expect(none.error?.message).toContain("holidays or days off")
    const again = await send(hr, ENTER, {
      employeeId: ids.selvi,
      values: await leave("Casual leave", monday()),
    })
    expect(again.error?.message).toContain("already leave")
  })

  it("never gives the last days twice, however fast somebody asks", async () => {
    const id = await add("Quick Quintus")
    // Four weeks of one year, whenever this runs.
    let start = `${THIS_YEAR - 1}-06-01`
    while (weekday(start) !== 1) start = addDays(start, 1)
    const replies = await Promise.all(
      Array.from({ length: 4 }, async (_, week) =>
        send(hr, ENTER, {
          employeeId: id,
          values: await leave(
            "Casual leave",
            addDays(start, week * 7),
            addDays(start, week * 7 + 4)
          ),
        })
      )
    )
    // Twelve days are enough for two weeks of five or six working days, not for three.
    expect(replies.filter((reply) => !reply.error)).toHaveLength(2)
    const casual = await balanceIn(id, "Casual leave", THIS_YEAR - 1)
    expect(casual.left).toBeGreaterThanOrEqual(0)
  })

  it("gives cancelled and refused leave back", async () => {
    const day = nextWeek()
    const sickLeave = () => balanceIn(ids.divya, "Sick leave", Number(day.slice(0, 4)))
    const before = await sickLeave()
    const ask = async () =>
      (await send(divya, ASK, { values: await leave("Sick leave", day) })).data!
        .askForLeave as { id: string }
    const first = await ask()
    expect((await send(manager, WITHDRAW, { id: first.id })).error?.code).toBe(
      "NOT_ALLOWED"
    )
    expect((await send(divya, WITHDRAW, { id: first.id })).error).toBeUndefined()
    const second = await ask()
    await decide(manager, "Sick leave of Divya")
    expect((await send(divya, CANCEL, { id: second.id })).error).toBeUndefined()
    expect(await sickLeave()).toEqual(before)
    await superuser(async (client) => {
      const { rows } = await client.query(
        `select id from leave_requests where status = 'approved' and employee_id = $1`,
        [ids.divya]
      )
      // Leave that has started is a matter for HR.
      expect((await send(divya, CANCEL, { id: rows[0].id })).error?.message).toContain(
        "has started"
      )
    })
  })

  it("gives leave once, however often the daily work runs", async () => {
    const before = await balanceOf(divya, "Earned leave")
    expect(before.given).toBe(2 * Number(TODAY.slice(5, 7)))
    let orgId = ""
    await superuser(async (client) => {
      orgId = (
        await client.query(`select id from organisations where slug = $1`, [place.slug])
      ).rows[0].id
    })
    await Promise.all(
      [1, 2, 3].map(() => asSystem(orgId, (workspace) => giveLeaveDue(workspace)))
    )
    expect(await balanceOf(divya, "Earned leave")).toEqual(before)
  })

  it("brings leave along from last year up to the limit, and follows later changes", async () => {
    const id = await add("Carrying Chitra")
    const lastYear = Number(TODAY.slice(0, 4)) - 1
    let orgId = ""
    const earned = async () =>
      (
        await hr.browser.do<{ name: string; left: number }[]>(BALANCES, {
          at: place.at,
          employeeId: id,
        })
      ).find((entry) => entry.name === "Earned leave")!.left
    const usual = await earned()
    await superuser(async (client) => {
      orgId = (
        await client.query(`select id from organisations where slug = $1`, [place.slug])
      ).rows[0].id
      await client.query(
        `insert into leave_entries (org_id, employee_id, leave_type_id, year, kind, half_days, period)
         select $1, $2, id, $3, 'given', 70, 'old' from leave_types where org_id = $1 and name = 'Earned leave'`,
        [orgId, id, lastYear]
      )
    })
    const run = () => asSystem(orgId, (workspace) => giveLeaveDue(workspace, [id]))
    await run()
    await run()
    expect(await earned()).toBe(usual + 60)
    // Twelve more days taken last year leave 46 half days to bring along.
    let day = `${lastYear}-06-01`
    while (weekday(day) !== 1) day = addDays(day, 1)
    const values = await leave("Earned leave", day, addDays(day, 13))
    expect((await send(hr, ENTER, { employeeId: id, values })).error).toBeUndefined()
    expect(await earned()).toBe(usual + 46)
  })
})

describe("attendance", () => {
  const month_ = (employeeId: string) =>
    hr.browser.do<{
      closed: boolean
      totals: Record<string, number>
      days: { date: string; kind: string }[]
    }>(MONTH, { at: place.at, employeeId, month })
  const kindOn = async (employeeId: string, date: string) =>
    (await month_(employeeId)).days.find((day) => day.date === date)?.kind

  it("checks in and out once, also with two quick taps", async () => {
    const replies = await Promise.all([1, 2, 3].map(() => send(divya, CHECK_IN)))
    expect(replies.filter((reply) => !reply.error)).toHaveLength(1)
    const owner = await send(place.owner, CHECK_IN)
    expect(owner.error?.message).toContain("not in the list of employees")
  })

  it("loads a file from a device, and the same file again changes nothing", async () => {
    const days = [2, 3].map((offset) => monday(offset))
    const rows = days.flatMap((date) => [
      { code: "chn-002", date, time: 575 },
      { code: "chn-002", date, time: 1115 },
    ])
    rows.push(
      { code: "chn-002", date: monday(5), time: 600 },
      { code: "XX-9", date: monday(5), time: 600 }
    )
    expect(await hr.browser.do(IMPORT, { at: place.at, rows, isFirst: true })).toEqual({
      added: 5,
      known: 0,
      unknownCodes: ["XX-9"],
    })
    expect(
      await hr.browser.do(IMPORT, { at: place.at, rows, isFirst: true })
    ).toMatchObject({ added: 0, known: 5 })
    // The month before has nothing, so the app was not in use and nobody was absent.
    const before = await hr.browser.do<{ days: object[] }>(MONTH, {
      at: place.at,
      employeeId: ids.divya,
      month: addMonths(firstDay, -1).slice(0, 7),
    })
    expect(before.days).toEqual([])
    expect(await kindOn(ids.divya, monday(2))).toBe("present")
    expect(await kindOn(ids.divya, monday())).toBe("leave")
    expect(await kindOn(ids.divya, monday(4))).toBe("holiday")
    expect(await kindOn(ids.divya, monday(5))).toBe("missing")
    expect(await kindOn(ids.divya, monday(6))).toBe("off")
    expect(await kindOn(ids.divya, monday(7))).toBe("absent")
  })

  it("corrects a day only when the manager agrees", async () => {
    const values = {
      date: monday(5),
      cameAt: 600,
      leftAt: 1140,
      reason: "Forgot to check out",
    }
    expect((await send(divya, ASK_CORRECTION, { values })).data?.askForCorrection).toBe(
      "approval"
    )
    expect((await send(divya, ASK_CORRECTION, { values })).error?.code).toBe("CONFLICT")
    expect(await kindOn(ids.divya, monday(5))).toBe("missing")
    await decide(manager, "Attendance of Divya")
    expect(await kindOn(ids.divya, monday(5))).toBe("late")
    const future = await send(divya, ASK_CORRECTION, {
      values: { ...values, date: addDays(TODAY, 1) },
    })
    expect(future.error?.field).toBe("date")
  })

  it("names what is still open before a month can be closed", async () => {
    const asked = (
      await send(divya, ASK, { values: await leave("Casual leave", monday(8)) })
    ).data!.askForLeave as { id: string }
    const points = await hr.browser.do<{ text: string }[]>(POINTS, {
      at: place.at,
      month,
    })
    expect(points.map((point) => point.text)).toEqual([
      "Divya K asked for leave, and nobody has decided yet.",
    ])
    expect((await send(hr, CLOSE, { month })).error?.message).toContain(
      "nobody has decided"
    )
    await divya.browser.do(WITHDRAW, { at: place.at, id: asked.id })
    expect(
      (await send(hr, CLOSE, { month: TODAY.slice(0, 7) })).error?.message
    ).toContain("not over yet")
  })

  it("puts a correction either into the closed month or not, when both happen at once", async () => {
    const before = await month_(ids.selvi)
    const days = before.days.filter((day) => day.kind === "absent").slice(0, 5)
    const [closed, ...corrections] = await Promise.all([
      send(hr, CLOSE, { month }),
      ...days.map(({ date }) =>
        send(place.owner, CORRECT, {
          employeeId: ids.selvi,
          values: { date, cameAt: 570, leftAt: 1110, reason: "Was here" },
        })
      ),
    ])
    expect(closed.error).toBeUndefined()
    const after = await month_(ids.selvi)
    expect(after.closed).toBe(true)
    const accepted = corrections.filter((reply) => !reply.error).length
    expect(after.totals.present).toBe(before.totals.present + accepted * 2)
    for (const reply of corrections.filter((entry) => entry.error))
      expect(reply.error?.message).toContain("closed")
    await superuser(async (client) => {
      const { rows } = await client.query(
        `select count(*)::int as days, count(distinct d.employee_id)::int as people from attendance_days d
         join attendance_months m on m.id = d.closing_id join organisations o on o.id = m.org_id where o.slug = $1`,
        [place.slug]
      )
      const length = Number(endOfMonth(firstDay).slice(8))
      expect(rows[0].days).toBe(length * rows[0].people)
    })
  })

  it("lets nothing change a closed month", async () => {
    const values = { date: monday(9), cameAt: 570, leftAt: 1110, reason: "Too late" }
    const late = { ...employee("Too Late"), joinedOn: monday() }
    for (const [query, variables] of [
      [CORRECT, { employeeId: ids.divya, values }],
      [ENTER, { employeeId: ids.divya, values: await leave("Unpaid leave", monday(9)) }],
      [
        IMPORT,
        { rows: [{ code: "CHN-002", date: monday(9), time: 1200 }], isFirst: false },
      ],
      [HOLIDAY, { values: { date: monday(9), name: "Late idea" } }],
      [ADD, { values: late }],
      [LEAVING, { id: ids.divya, values: { resignedOn: monday(), lastDay: monday(10) } }],
    ] as const) {
      const reply = await send(hr, query, variables)
      expect(reply.error?.message, query.slice(0, 60)).toMatch(/closed/)
    }
    // Leave that lies in the closed month cannot be given back either.
    await superuser(async (client) => {
      const { rows } = await client.query(
        `select id from leave_requests where status = 'approved' and employee_id = $1`,
        [ids.divya]
      )
      expect((await send(hr, CANCEL, { id: rows[0].id })).error?.message).toMatch(
        /closed/
      )
      await expect(
        client.query(
          `insert into punches (org_id, employee_id, at, source, created_by) select org_id, id, $2, 'device', id from employees where id = $1`,
          [ids.divya, momentOf(monday(9), 600)]
        )
      ).rejects.toThrow(/is closed/)
    })
    await asDatabaseUser(process.env.TEST_OWNER_URL!, (client) =>
      expect(
        client.query(`update attendance_days set present = 2, absent = 0`)
      ).rejects.toThrow()
    )
  })

  it("opens again only with proof and a reason", async () => {
    await forgetProof(hr)
    expect((await send(hr, REOPEN, { month, reason: "Wrong shift" })).error?.code).toBe(
      "PROOF_REQUIRED"
    )
    expect((await send(place.owner, REOPEN, { month, reason: "" })).error?.code).toBe(
      "INVALID"
    )
    expect(
      (await send(place.owner, REOPEN, { month, reason: "Wrong shift" })).error
    ).toBeUndefined()
    const values = { date: monday(9), cameAt: 570, leftAt: 1110, reason: "Was here" }
    expect(
      (await send(hr, CORRECT, { employeeId: ids.divya, values })).error
    ).toBeUndefined()
    expect((await send(hr, CLOSE, { month })).error).toBeUndefined()
  })
})

it("reports people only to who may see them, and adds up", async () => {
  const REPORT = `query($at: PlaceInput!, $request: ReportInput!) { report(at: $at, request: $request) { tables { title rows { kind cells } } } }`
  const request = (id: string) => ({
    request: { id, from: firstDay, to: endOfMonth(firstDay), view: "one" },
  })
  type Reply = {
    tables: { rows: { kind: string; cells: (string | number | null)[] }[] }[]
  }
  const attendance = await hr.browser.do<Reply>(REPORT, {
    at: place.at,
    ...request("attendanceSummary"),
  })
  const row = attendance.tables[0].rows.find((entry) => entry.cells[0] === "Divya K")!
  const { totals } = await hr.browser.do<{ totals: Record<string, number> }>(MONTH, {
    at: place.at,
    employeeId: ids.divya,
    month,
  })
  expect(row.cells[3]).toBe(totals.present * 500)
  expect(row.cells[6]).toBe(totals.absent * 500)
  const long = { ...request("attendanceSummary").request, from: addMonths(firstDay, -12) }
  expect((await send(hr, REPORT, { request: long })).error?.message).toContain(
    "12 months at most"
  )
  const headcount = await hr.browser.do<Reply>(REPORT, {
    at: place.at,
    ...request("headcount"),
  })
  const list = await hr.browser.do<{ total: number }>(LIST, { at: place.at })
  expect(headcount.tables[0].rows.at(-1)!.cells[2]).toBe(list.total)
  const viewer = await join(place, "Viewer")
  expect((await send(viewer, REPORT, request("headcount"))).error).toBeUndefined()
  expect((await send(viewer, REPORT, request("leaveBalances"))).error?.code).toBe(
    "NOT_ALLOWED"
  )
  expect((await send(divya, REPORT, request("headcount"))).error?.code).toBe(
    "NOT_ALLOWED"
  )
})
