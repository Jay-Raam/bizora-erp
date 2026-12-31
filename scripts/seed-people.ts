import { eq } from "drizzle-orm"
import { employees, leaveEntries } from "@/server/db/schema"
import { inWorkspace, type Workspace } from "@/server/modules/access/workspace"
import { importPunches } from "@/server/modules/attendance/attendance.service"
import {
  addEmployee,
  confirmEmployee,
  setLeaving,
} from "@/server/modules/employees/employees.service"
import { listLeaveTypes } from "@/server/modules/leave/balances.service"
import { requestLeave } from "@/server/modules/leave/leave.service"
import {
  addHoliday,
  assignShift,
  saveDepartment,
  saveShift,
} from "@/server/modules/people-setup/setup.service"
import type { Session } from "@/server/security/sessions"
import { addDays, addMonths, startOfMonth, todayInIndia } from "@/shared/dates"
import type { PunchRow } from "@/shared/people/people.schema"
import { PUNCHES_AT_ONCE } from "@/shared/people/punch-file"

const ORGANISATION = "meenakshi-textiles"
const CLIENT = { ip: null, userAgent: "Sample data" }
const TODAY = todayInIndia()
const FIRST_DAY = startOfMonth(addMonths(TODAY, -2))

/** [name, sign-in, branch, department, job, reports to, first day] */
const PEOPLE = [
  [
    "Priya Raman",
    "priya@example.com",
    "chennai",
    "Office",
    "Branch manager",
    "",
    "2021-06-01",
  ],
  [
    "Karthik S",
    "karthik@example.com",
    "chennai",
    "Office",
    "Accountant",
    "Priya Raman",
    "2022-02-14",
  ],
  [
    "Divya Krishnan",
    "divya@example.com",
    "chennai",
    "Sales",
    "Sales executive",
    "Priya Raman",
    "2023-08-01",
  ],
  [
    "Arun Prakash",
    "",
    "chennai",
    "Sales",
    "Sales executive",
    "Priya Raman",
    addMonths(TODAY, -3),
  ],
  [
    "Fathima Begum",
    "",
    "chennai",
    "Tailoring",
    "Senior tailor",
    "Priya Raman",
    "2019-04-10",
  ],
  ["Joseph Raj", "", "chennai", "Tailoring", "Tailor", "Fathima Begum", "2022-11-01"],
  ["Mohan Das", "", "chennai", "Store", "Night watch", "Priya Raman", "2020-01-20"],
  ["Selvi P", "", "madurai", "Sales", "Shop manager", "Priya Raman", "2020-09-01"],
  ["Ramesh Babu", "", "madurai", "Store", "Store keeper", "Selvi P", "2023-01-09"],
  ["Kavya Rao", "", "bengaluru", "Sales", "Shop manager", "Priya Raman", "2024-03-04"],
] as const

/** Adds employees with two months of check-ins, unless someone already works with employees. */
export async function addPeople(owner: Session, divya: Session) {
  const work = <Result>(job: (workspace: Workspace) => Promise<Result>, who = owner) =>
    inWorkspace(who, CLIENT, { organisation: ORGANISATION }, "member", job)
  const isFresh = await work(async ({ tx, access }) => {
    const count = await tx.$count(employees, eq(employees.orgId, access.organisation.id))
    return count === 0 && access.isOwner
  }).catch(() => false)
  if (!isFresh) return

  const ids = new Map<string, string>()
  await work(async (workspace) => {
    const departments = new Map<string, string>()
    for (const name of new Set(PEOPLE.map((person) => person[3])))
      departments.set(name, await saveDepartment(workspace, null, name))
    for (const [name, email, branch, department, jobTitle, manager, joinedOn] of PEOPLE) {
      const branchId = workspace.access.branches.find(
        (entry) => entry.slug === branch
      )!.id
      const isNew = joinedOn > addMonths(TODAY, -6)
      const id = await addEmployee(workspace, {
        name,
        email,
        phone: "",
        address: "",
        birthDate: null,
        emergencyName: "",
        emergencyPhone: "",
        branchId,
        departmentId: departments.get(department)!,
        jobTitle,
        managerId: ids.get(manager) ?? null,
        code: "",
        joinedOn,
        probationUntil: isNew ? addMonths(joinedOn, 6) : null,
      })
      ids.set(name, id)
      if (!isNew) await confirmIfNeeded(workspace, id, joinedOn)
    }
    const night = await saveShift(workspace, null, {
      name: "Night",
      startsAt: 22 * 60,
      endsAt: 6 * 60,
      breakMinutes: 30,
      graceMinutes: 10,
      fullDayMinutes: 420,
      halfDayMinutes: 210,
      offDays: [0],
    })
    await assignShift(workspace, ids.get("Mohan Das")!, night, FIRST_DAY)
    await addHoliday(workspace, {
      date: addDays(TODAY, 21),
      name: "Shop anniversary",
      branchId: null,
    })
    await setLeaving(workspace, ids.get("Joseph Raj")!, {
      resignedOn: addDays(TODAY, -6),
      lastDay: addDays(TODAY, 24),
    })
  })

  await work(async (workspace) => {
    const rows = await makePunches(workspace, ids)
    for (let start = 0; start < rows.length; start += PUNCHES_AT_ONCE)
      await importPunches(
        workspace,
        rows.slice(start, start + PUNCHES_AT_ONCE),
        start === 0
      )
    const type = (await listLeaveTypes(workspace)).find(
      (entry) => entry.name === "Sick leave"
    )!
    const day = nextWorkingDay(addDays(FIRST_DAY, 9))
    // At the start of a year that day is in the last one, when nobody was in the app yet.
    const year = Number(day.slice(0, 4))
    if (year < Number(TODAY.slice(0, 4)))
      await workspace.tx.insert(leaveEntries).values({
        orgId: workspace.access.organisation.id,
        employeeId: ids.get("Kavya Rao")!,
        leaveTypeId: type.id,
        year,
        kind: "given",
        halfDays: 24,
        period: String(year),
      })
    await requestLeave(workspace, ids.get("Kavya Rao")!, {
      leaveTypeId: type.id,
      from: day,
      to: day,
      part: "whole",
      reason: "Fever",
    })
  })
  // Asked for by an employee, so it waits for the manager.
  await work(async (workspace) => {
    const type = (await listLeaveTypes(workspace)).find(
      (entry) => entry.name === "Casual leave"
    )!
    const from = nextWorkingDay(addDays(TODAY, 10))
    await requestLeave(workspace, ids.get("Divya Krishnan")!, {
      leaveTypeId: type.id,
      from,
      to: nextWorkingDay(addDays(from, 1)),
      part: "whole",
      reason: "Wedding in the family",
    })
  }, divya)
  console.log("Added sample employees, check-ins and leave.")
}

const weekday = (date: string) => new Date(date).getUTCDay()
const nextWorkingDay = (date: string) => (weekday(date) === 0 ? addDays(date, 1) : date)

async function confirmIfNeeded(workspace: Workspace, id: string, on: string) {
  const [person] = await workspace.tx.select().from(employees).where(eq(employees.id, id))
  if (!person.confirmedOn) await confirmEmployee(workspace, id, on)
}

/** Check-ins as a device writes them. The same people always get the same times. */
async function makePunches(
  workspace: Workspace,
  ids: Map<string, string>
): Promise<PunchRow[]> {
  const codes = new Map(
    (await workspace.tx.select().from(employees)).map(({ id, code }) => [id, code])
  )
  const rows: PunchRow[] = []
  let seed = 7
  const upTo = (most: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed % most
  }
  for (const [name, , , , , , joinedOn] of PEOPLE) {
    const code = codes.get(ids.get(name)!)!
    for (let date = FIRST_DAY; date < TODAY; date = addDays(date, 1)) {
      const chance = upTo(100)
      if (date < joinedOn || weekday(date) === 0 || chance < 3) continue
      if (name === "Mohan Das") {
        rows.push({ code, date, time: 21 * 60 + 50 + upTo(12) })
        if (addDays(date, 1) < TODAY)
          rows.push({ code, date: addDays(date, 1), time: 6 * 60 + upTo(10) })
        continue
      }
      rows.push({ code, date, time: 9 * 60 + 15 + upTo(chance < 12 ? 50 : 22) })
      // Now and then somebody forgets to check out, or stays longer.
      if (chance !== 50)
        rows.push({ code, date, time: 18 * 60 + 25 + upTo(chance > 92 ? 110 : 20) })
    }
  }
  return rows
}
