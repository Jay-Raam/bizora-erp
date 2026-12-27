import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { toPaise as rupees } from "@/shared/money"
import { profileSchema, salaryFormSchema } from "@/shared/payroll/payroll.schema"
import {
  payRuleSchema,
  type EsiRule,
  type PfRule,
  type PtRule,
  type TaxRule,
} from "@/shared/payroll/rules.schema"
import {
  countWages,
  esiShares,
  pfShares,
  professionalTax,
} from "@/server/modules/payroll/contributions.rules"
import { bankFile, pfFile } from "@/server/modules/payroll/pay-files"
import {
  workOutPayslip,
  type PayFacts,
  type SalaryPart,
} from "@/server/modules/payroll/payslip.rules"
import { splitAmount } from "@/server/modules/payroll/rounding"
import { monthTax, yearTax, type TaxFacts } from "@/server/modules/payroll/tax.rules"

/** The very rates that new organisations get, read from the migration. */
const migration = readFileSync("drizzle/0013_payroll_security.sql", "utf8")
function seeded<Rule>(kind: string, place: string, startsOn: string): Rule {
  const start = `'${kind}', '${place}', '${startsOn}', '`
  const from = migration.indexOf(start) + start.length
  const values = JSON.parse(migration.slice(from, migration.indexOf("')", from)))
  return payRuleSchema.parse({ kind, values }).values as Rule
}
const PF = seeded<PfRule>("pf", "", "2026-09-17")
const OLD_PF = seeded<PfRule>("pf", "", "2014-09-01")
const ESI = seeded<EsiRule>("esi", "", "2019-07-01")
const TAX = seeded<TaxRule>("tax", "", "2026-04-01")
const CHENNAI = seeded<PtRule>("pt", "Tamil Nadu, Greater Chennai", "2024-10-01")
const KARNATAKA = seeded<PtRule>("pt", "Karnataka", "2025-04-01")

describe("income tax of a year, against published examples", () => {
  const newTax = (income: number) => yearTax(rupees(income), TAX.new, TAX.cess) / 100
  it("follows the slabs with cess", () => {
    expect(newTax(14_25_000)).toBe(97_500)
    expect(newTax(12_75_000)).toBe(74_100)
  })
  it("takes nothing up to 12 lakh, and little just above", () => {
    expect(newTax(12_00_000)).toBe(0)
    expect(newTax(12_10_000)).toBe(10_400)
    expect(newTax(12_50_000)).toBe(52_000)
  })
  it("adds the surcharge above 50 lakh, but never more than the extra income", () => {
    expect(newTax(59_25_000)).toBe(15_52_980)
    const [below, above] = [newTax(50_00_000), newTax(50_01_000)]
    expect(above - below).toBe(1_040)
  })
  it("never falls when the income grows", () => {
    let before = 0
    for (let income = 0; income <= 2_20_00_000; income += 7_000) {
      const tax = newTax(income)
      expect(tax).toBeGreaterThanOrEqual(before)
      before = tax
    }
  })
  it("knows the old rules with their rebate and age", () => {
    const oldTax = (income: number, slabs = TAX.old.slabs) =>
      yearTax(rupees(income), TAX.old, TAX.cess, slabs) / 100
    expect(oldTax(5_00_000)).toBe(0)
    expect(oldTax(10_00_000)).toBe(1_17_000)
    expect(oldTax(10_00_000, TAX.old.slabs60)).toBe(1_14_400)
    expect(oldTax(10_00_000, TAX.old.slabs80)).toBe(1_04_000)
  })
})

describe("income tax of a month", () => {
  const facts = (more: Partial<TaxFacts> = {}): TaxFacts => ({
    regime: "new",
    hasPan: true,
    age: 30,
    deductions: 0,
    professionalTax: 0,
    paidIncome: 0,
    paidTax: 0,
    thisMonth: rupees(1_25_000),
    expected: rupees(1_25_000 * 11),
    monthsLeft: 12,
    ...more,
  })
  it("spreads the year evenly", () => {
    expect(monthTax(TAX, facts())).toBe(rupees(8_125))
  })
  it("catches up after a raise in October", () => {
    const october = facts({
      paidIncome: rupees(1_25_000 * 6),
      paidTax: rupees(8_125 * 6),
      thisMonth: rupees(1_40_000),
      expected: rupees(1_40_000 * 5),
      monthsLeft: 6,
    })
    expect(monthTax(TAX, october)).toBe(rupees(10_465))
  })
  it("never gives money back, and uses the higher rate without a PAN", () => {
    expect(monthTax(TAX, facts({ paidTax: rupees(2_00_000) }))).toBe(0)
    expect(monthTax(TAX, facts({ hasPan: false }))).toBe(rupees(23_750))
    const small = { thisMonth: rupees(30_000), expected: rupees(3_30_000) }
    expect(monthTax(TAX, facts({ hasPan: false, ...small }))).toBe(0)
  })
  it("takes checked deductions off only under the old rules", () => {
    const declared = { deductions: rupees(2_00_000), professionalTax: rupees(2_500) }
    expect(monthTax(TAX, facts(declared))).toBe(rupees(8_125))
    // 15,00,000 - 50,000 - 2,00,000 - 2,500 = 12,47,500
    expect(monthTax(TAX, facts({ ...declared, regime: "old" }))).toBe(rupees(16_185))
  })
})

describe("PF, ESI and professional tax", () => {
  it("counts the excess of allowances as wages", () => {
    expect(countWages(rupees(12_000), rupees(20_000))).toBe(rupees(16_000))
    expect(countWages(rupees(20_000), rupees(10_000))).toBe(rupees(20_000))
  })
  const member = { pfOnAll: false, pension: true, age: 30 }
  it("stops at the limit, before and after it was raised", () => {
    expect(pfShares(PF, rupees(40_000), member)).toEqual({
      pfWages: rupees(25_000),
      pensionWages: rupees(25_000),
      pfEmployee: rupees(3_000),
      pfEmployer: rupees(917),
      pension: rupees(2_083),
      insurance: rupees(125),
      pfAdmin: rupees(125),
    })
    expect(pfShares(OLD_PF, rupees(40_000), member)).toMatchObject({
      pfEmployee: rupees(1_800),
      pension: rupees(1_250),
      pfEmployer: rupees(550),
    })
  })
  it("can go above the limit, but the pension cannot", () => {
    const all = pfShares(PF, rupees(40_000), { ...member, pfOnAll: true })
    expect(all).toMatchObject({ pfEmployee: rupees(4_800), pension: rupees(2_083) })
    expect(all.pfEmployer + all.pension).toBe(rupees(4_800))
  })
  it("has no pension from 58 on", () => {
    expect(pfShares(PF, rupees(20_000), { ...member, age: 58 })).toMatchObject({
      pension: 0,
      pensionWages: 0,
      pfEmployer: rupees(2_400),
    })
  })
  it("rounds ESI up and keeps people covered until the half-year ends", () => {
    const person = { disabled: false, coveredBefore: false, fullWages: rupees(20_990) }
    expect(esiShares(ESI, rupees(20_990), person)).toEqual({
      esiWages: rupees(20_990),
      esiEmployee: rupees(158),
      esiEmployer: rupees(683),
    })
    const raised = { ...person, fullWages: rupees(22_000) }
    expect(esiShares(ESI, rupees(22_000), raised).esiEmployee).toBe(0)
    expect(
      esiShares(ESI, rupees(22_000), { ...raised, coveredBefore: true }).esiEmployee
    ).toBe(rupees(165))
    expect(
      esiShares(ESI, rupees(22_000), { ...raised, disabled: true }).esiEmployee
    ).toBe(rupees(165))
  })
  it("takes professional tax every month in Karnataka, and more in February", () => {
    const month = { grossBefore: 0, monthsBefore: 0, monthsWorked: 1, isLastMonth: false }
    const tax = (gross: number, monthNumber = 5) =>
      professionalTax(KARNATAKA, { ...month, gross: rupees(gross), monthNumber }) / 100
    expect([tax(24_999), tax(25_000), tax(90_000), tax(25_000, 2)]).toEqual([
      0, 200, 200, 300,
    ])
  })
  it("takes it twice a year in Chennai, from the pay of the half-year", () => {
    const facts = {
      gross: rupees(9_000),
      grossBefore: rupees(45_000),
      monthsBefore: 5,
      monthsWorked: 6,
      isLastMonth: false,
    }
    const tax = (more: object) =>
      professionalTax(CHENNAI, { ...facts, monthNumber: 9, ...more }) / 100
    expect(tax({})).toBe(930)
    expect(tax({ monthNumber: 8 })).toBe(0)
    expect(tax({ monthNumber: 8, isLastMonth: true })).toBe(930)
    // Only two of six months are known here, so the other four are counted like them.
    expect(tax({ grossBefore: rupees(9_000), monthsBefore: 1 })).toBe(930)
  })
})

describe("a payslip", () => {
  const part = (name: string, amount: number, isWage = true): SalaryPart => ({
    id: name,
    name,
    isWage,
    amount: rupees(amount),
  })
  const SALARY = [part("Basic", 15_000), part("House rent allowance", 9_000, false)]
  const days = (count: number, more: object = {}) =>
    Array.from({ length: count }, () => ({
      salary: SALARY as SalaryPart[] | null,
      unpaid: 0,
      branchId: "a",
      ...more,
    }))
  const facts = (more: Partial<PayFacts> = {}): PayFacts => ({
    days: days(30),
    daysInMonth: 30,
    overtimeMinutes: 0,
    overtimePercent: 0,
    extras: [],
    loans: [],
    isLeaving: false,
    person: {
      pf: true,
      pfOnAll: false,
      pension: true,
      esi: true,
      professionalTax: true,
      disabled: false,
      age: 30,
      esiCoveredBefore: false,
    },
    rules: { pf: PF, esi: ESI, tax: TAX, pt: null },
    pt: {
      monthNumber: 11,
      grossBefore: 0,
      monthsBefore: 0,
      monthsWorked: 1,
      isLastMonth: false,
    },
    tax: {
      regime: "new",
      hasPan: true,
      age: 30,
      deductions: 0,
      professionalTaxBefore: 0,
      paidIncome: 0,
      paidTax: 0,
      monthsAfter: 4,
      monthsLeft: 5,
    },
    ...more,
  })
  /** What has to be true for every payslip, whatever goes into it. */
  function workOut(more: Partial<PayFacts> = {}) {
    const slip = workOutPayslip(facts(more))
    const sum = (kind: string) =>
      slip.lines
        .filter((line) => line.kind === kind)
        .reduce((all, line) => all + line.amount, 0)
    expect(sum("earning")).toBe(slip.gross)
    expect(sum("deduction")).toBe(slip.gross - slip.net)
    for (const amount of [slip.net, slip.gross, slip.cost])
      expect(Math.abs(amount % 100)).toBe(0)
    return slip
  }

  it("pays a full month in full", () => {
    // Basic 15,000: PF 1,800 and ESI 112.50, rounded up.
    expect(workOut()).toMatchObject({
      gross: rupees(24_000),
      pfEmployee: rupees(1_800),
      esiEmployee: rupees(113),
      incomeTax: 0,
      net: rupees(22_087),
      cost: rupees(24_000 + 1_800 + 75 + 75 + 488),
    })
  })
  it("takes off days without pay, also half ones", () => {
    const some = [...days(27), ...days(1, { unpaid: 1 }), ...days(2, { unpaid: 2 })]
    const slip = workOut({ days: some })
    expect(slip).toMatchObject({ unpaidHalves: 5, gross: rupees(24_000 - 2_000) })
  })
  it("pays someone who joins or gets a raise in the middle by days", () => {
    expect(workOut({ days: days(15) }).gross).toBe(rupees(12_000))
    const raise = [part("Basic", 30_000), part("House rent allowance", 9_000, false)]
    const mixed = [...days(20), ...days(10, { salary: raise })]
    expect(workOut({ days: mixed }).gross).toBe(rupees(29_000))
  })
  it("costs both branches of someone who moved", () => {
    const moved = [...days(12), ...days(18, { branchId: "b" })]
    expect(workOut({ days: moved }).shares).toEqual([
      { branchId: "a", parts: 12 },
      { branchId: "b", parts: 18 },
    ])
  })
  it("treats each kind of extra as the law does", () => {
    const extra = (kind: PayFacts["extras"][number]["kind"], amount: number) => ({
      kind,
      label: "",
      amount: rupees(amount),
    })
    const plain = workOut()
    expect(workOut({ extras: [extra("arrears", 1_000)] }).pfEmployee).toBe(rupees(1_920))
    expect(workOut({ extras: [extra("bonus", 1_000)] })).toMatchObject({
      pfEmployee: plain.pfEmployee,
      taxable: plain.taxable + rupees(1_000),
    })
    expect(workOut({ extras: [extra("expenses", 1_000)] }).taxable).toBe(plain.taxable)
    const taken = workOut({ extras: [extra("deduction", 1_000)] })
    expect([taken.gross, taken.net]).toEqual([plain.gross, plain.net - rupees(1_000)])
  })
  it("pays overtime at the chosen rate", () => {
    // 15,000 / 26 days / 8 hours = 72.12 an hour, twice that for 10 hours.
    const slip = workOut({ overtimeMinutes: 600, overtimePercent: 200 })
    expect(slip.lines).toContainEqual({
      kind: "earning",
      label: "Overtime",
      amount: rupees(1_442),
    })
  })
  it("takes loans last, never more than there is, and all at the end", () => {
    const loans = [{ id: "x", left: rupees(50_000), monthly: rupees(2_000) }]
    expect(workOut({ loans }).loans).toBe(rupees(2_000))
    expect(workOut({ loans: [{ ...loans[0], left: rupees(500) }] }).loans).toBe(
      rupees(500)
    )
    expect(workOut({ loans, isLeaving: true })).toMatchObject({
      net: 0,
      loans: rupees(22_087),
    })
    const slip = workOut({ loans, days: days(1) })
    expect(slip.net).toBe(0)
  })
})

it("splits an amount without losing a paisa", () => {
  expect(splitAmount(100, [1, 1, 1])).toEqual([34, 33, 33])
  expect(splitAmount(rupees(9_999), [12, 18]).reduce((a, b) => a + b)).toBe(rupees(9_999))
  expect(splitAmount(0, [1, 2])).toEqual([0, 0])
})

it("writes files that the bank and the PF portal can read", () => {
  const line = pfFile([
    {
      uan: "100000000001",
      name: "D'Souza #~# Mary",
      gross: rupees(24_000),
      pfWages: rupees(15_000),
      pensionWages: rupees(15_000),
      insuranceWages: rupees(15_000),
      pfEmployee: rupees(1_800),
      pension: rupees(1_250),
      pfEmployer: rupees(550),
      unpaidHalves: 5,
    },
  ])
  expect(line).toBe(
    "100000000001#~#D SOUZA MARY#~#24000#~#15000#~#15000#~#15000#~#1800#~#1250#~#550#~#2#~#0"
  )
  const file = bankFile([
    {
      name: "=cmd()",
      accountNumber: "00123456789",
      ifsc: "HDFC0001234",
      net: rupees(22_087),
      reference: "Salary",
    },
  ])
  expect(file.split("\r\n")[1]).toBe("'=cmd(),00123456789,HDFC0001234,22087.00,Salary")
})

it("refuses numbers that cannot be right", () => {
  const profile = {
    pan: "",
    accountNumber: "",
    ifsc: "",
    uan: "",
    esiNumber: "",
    pf: true,
    pfOnAll: false,
    pension: true,
    esi: true,
    professionalTax: true,
    disabled: false,
  }
  expect(profileSchema.parse({ ...profile, pan: " abcde1234f " }).pan).toBe("ABCDE1234F")
  expect(profileSchema.parse(profile)).toMatchObject({ pan: null, accountNumber: null })
  for (const wrong of [
    { pan: "ABC" },
    { accountNumber: "12-34" },
    { ifsc: "HDFC1" },
    { uan: "12" },
  ])
    expect(profileSchema.safeParse({ ...profile, ...wrong }).success).toBe(false)
  const id = "0197a3c0-0000-7000-8000-000000000001"
  const salary = { startsOn: "2026-12-01", reason: "Joining" }
  expect(
    salaryFormSchema.safeParse({ ...salary, lines: [{ componentId: id, amount: "" }] })
      .success
  ).toBe(false)
  const falling = {
    period: "month",
    slabs: [
      { above: 200, amount: 1 },
      { above: 100, amount: 2 },
    ],
  }
  expect(payRuleSchema.safeParse({ kind: "pt", values: falling }).success).toBe(false)
})
