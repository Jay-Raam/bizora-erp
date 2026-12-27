import { beforeAll, describe, expect, it } from "vitest"
import { startOfFinancialYear, todayInIndia } from "@/shared/dates"
import {
  bonusMonths,
  bonusOf,
  gratuityOf,
  serviceOf,
  wagesOf,
} from "@/shared/payroll/settlement"
import { createOrganisation, join, type Person, type TestOrganisation } from "./browser"

const ADD = `mutation($at: PlaceInput!, $values: NewEmployeeInput!) { addEmployee(at: $at, values: $values) }`
const SALARY = `mutation($at: PlaceInput!, $employeeId: ID!, $values: SalaryInput!) { setSalary(at: $at, employeeId: $employeeId, values: $values) { status } }`
const SETUP = `query($at: PlaceInput!) { paySetup(at: $at) { components { id name } } }`
const SETTLE = `query($at: PlaceInput!, $employeeId: ID!, $lastDay: Day!, $needsYears: Int!) {
  settlement(at: $at, employeeId: $employeeId, lastDay: $lastDay, needsYears: $needsYears) { wages years months eligible gratuity } }`
const BONUS = `query($at: PlaceInput!, $year: Int!, $rate: Int!, $limit: Paise!) { statutoryBonus(at: $at, year: $year, rate: $rate, limit: $limit) { name months amount added } }`
const ADD_BONUS = `mutation($at: PlaceInput!, $year: Int!, $rate: Int!, $limit: Paise!, $month: String!) { addStatutoryBonus(at: $at, year: $year, rate: $rate, limit: $limit, month: $month) }`

const thisYear = Number(startOfFinancialYear(todayInIndia()).slice(0, 4))
const bonus = { year: thisYear - 1, rate: 833, limit: 700_000 }
let place: TestOrganisation
let hr: Person
let employeeId: string

beforeAll(async () => {
  place = await createOrganisation("Settle Test")
  hr = await join(place, "Payroll", undefined, "Paul Payroll")
  const { browser } = place.owner
  employeeId = await browser.do<string>(ADD, {
    at: place.at,
    values: {
      name: "Ravi",
      email: "",
      phone: "",
      address: "",
      emergencyName: "",
      emergencyPhone: "",
      branchId: place.branchId("chennai"),
      jobTitle: "Clerk",
      code: "",
      joinedOn: "2019-04-01",
    },
  })
  const { components } = await browser.do<{
    components: { id: string; name: string }[]
  }>(SETUP, { at: place.at })
  const part = (name: string) => components.find((entry) => entry.name === name)!.id
  // Basic below half of the pay, so that the half counts instead.
  await browser.do(SALARY, {
    at: place.at,
    employeeId,
    values: {
      startsOn: "2019-04-01",
      reason: "Agreed salary",
      lines: [
        { componentId: part("Basic"), amount: 600_000 },
        { componentId: part("House rent allowance"), amount: 1_200_000 },
      ],
    },
  })
})

describe("the sums", () => {
  it("count service, wages and gratuity as the law says", () => {
    expect(serviceOf("2019-04-01", "2026-03-31")).toEqual({ years: 7, months: 0 })
    expect(serviceOf("2020-01-15", "2026-07-20")).toEqual({ years: 6, months: 6 })
    expect(wagesOf(600_000, 1_800_000)).toBe(900_000)
    // 26,000 × 15 ÷ 26 × 7 years.
    expect(gratuityOf(2_600_000, "2019-04-01", "2026-03-31", 5).amount).toBe(10_500_000)
    expect(gratuityOf(2_600_000, "2023-04-01", "2026-03-31", 5).amount).toBe(0)
    expect(gratuityOf(2_600_000, "2023-04-01", "2026-03-31", 1).amount).toBe(4_500_000)
  })

  it("count bonus on at most the limit, for the months worked", () => {
    expect(bonusMonths(2025, "2020-01-01", null, "2026-12-01")).toBe(12)
    expect(bonusMonths(2025, "2026-01-10", null, "2026-12-01")).toBe(3)
    expect(bonusMonths(2025, "2026-03-15", null, "2026-12-01")).toBe(0)
    expect(bonusOf(900_000, 12, 833, 700_000)).toBe(699_700)
  })
})

describe("somebody who leaves", () => {
  it("is shown gratuity on half of the pay, and leave", async () => {
    const found = await place.owner.browser.do<Record<string, unknown>>(SETTLE, {
      at: place.at,
      employeeId,
      lastDay: "2026-03-31",
      needsYears: 5,
    })
    expect(found).toMatchObject({
      wages: 900_000,
      years: 7,
      eligible: true,
      gratuity: 3_634_600,
    })
  })

  it("and the sums are only for those who see salaries", async () => {
    const sales = await join(place, "Sales", "chennai")
    const reply = await sales.browser.send(SETTLE, {
      at: place.at,
      employeeId,
      lastDay: "2026-03-31",
      needsYears: 5,
    })
    expect(reply.error?.code).toBe("NOT_ALLOWED")
  })
})

describe("the statutory bonus", () => {
  it("is added once for each person owed it", async () => {
    const list = () =>
      hr.browser.do<{ amount: number; months: number; added: boolean }[]>(BONUS, {
        at: place.at,
        ...bonus,
      })
    expect(await list()).toMatchObject([{ months: 12, amount: 699_700, added: false }])
    const add = () =>
      hr.browser.do<number>(ADD_BONUS, {
        at: place.at,
        ...bonus,
        month: todayInIndia().slice(0, 7),
      })
    expect(await add()).toBe(1)
    expect(await add()).toBe(0)
    expect((await list())[0].added).toBe(true)
  })
})

describe("the TDS statement", () => {
  it("asks who is there, and writes down nothing when nobody was paid", async () => {
    const reply = await hr.browser.send(
      `mutation($at: PlaceInput!, $year: Int!, $quarter: Int!) { tdsFile(at: $at, year: $year, quarter: $quarter) }`,
      { at: place.at, year: thisYear, quarter: 1 }
    )
    // Full PAN numbers need the password or app code again, unless that was just done.
    if (reply.error) expect(reply.error.code).toBe("PROOF_REQUIRED")
    else
      expect(reply.data!.tdsFile).toBe(
        "Month,Employee code,Name,PAN,Amount paid,Tax deducted"
      )
  })
})
