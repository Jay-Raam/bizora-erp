import { beforeAll, describe, expect, it } from "vitest"
import { addDays, addMonths, endOfMonth, startOfMonth } from "@/shared/dates"
import { toPaise as rupees } from "@/shared/money"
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
const CLOSE = `mutation($at: PlaceInput!, $month: String!) { closeAttendance(at: $at, month: $month) }`
const REOPEN = `mutation($at: PlaceInput!, $month: String!, $reason: String!) { reopenAttendance(at: $at, month: $month, reason: $reason) }`
const ENTER_LEAVE = `mutation($at: PlaceInput!, $employeeId: ID!, $values: LeaveInput!) { enterLeave(at: $at, employeeId: $employeeId, values: $values) { status } }`
const LEAVE_TYPES = `query($at: PlaceInput!) { peopleSetup(at: $at) { leaveTypes { id paid } } }`
const SETUP = `query($at: PlaceInput!) { paySetup(at: $at) { settings { pfOn } components { id name isWage } rules { kind place startsOn values } } }`
const SAVE_SETTINGS = `mutation($at: PlaceInput!, $values: PaySettingsInput!) { savePaySettings(at: $at, values: $values) }`
const SAVE_RULE = `mutation($at: PlaceInput!, $rule: PayRuleInput!) { savePayRule(at: $at, rule: $rule) }`
const SALARY = `mutation($at: PlaceInput!, $employeeId: ID!, $values: SalaryInput!) { setSalary(at: $at, employeeId: $employeeId, values: $values) { id status } }`
const REMOVE_SALARY = `mutation($at: PlaceInput!, $id: ID!) { removeSalary(at: $at, id: $id) }`
const PROFILE = `mutation($at: PlaceInput!, $employeeId: ID!, $values: PayProfileInput!) { savePayProfile(at: $at, employeeId: $employeeId, values: $values) }`
const DECLARE = `mutation($at: PlaceInput!, $employeeId: ID!, $values: TaxDeclarationInput!) { saveTaxDeclaration(at: $at, employeeId: $employeeId, values: $values) }`
const EXTRA = `mutation($at: PlaceInput!, $values: PayExtraInput!) { addPayExtra(at: $at, values: $values) }`
const LOAN = `mutation($at: PlaceInput!, $values: StaffLoanInput!) { giveStaffLoan(at: $at, values: $values) }`
const RECEIVE = `mutation($at: PlaceInput!, $id: ID!, $date: Day!, $accountId: ID!) { receiveStaffLoan(at: $at, id: $id, date: $date, accountId: $accountId) }`
const PERSON = `query($at: PlaceInput!, $employeeId: ID!) { personPay(at: $at, employeeId: $employeeId) { profile { hasPan panEnd hasAccount accountEnd } salaries { id total status } loans { id left } payslips { id month net isPaid } } }`
const PAYROLL = `query($at: PlaceInput!) { payroll(at: $at) { runs { id month status } readyMonth wantedMonth isSetUp } }`
const START = `mutation($at: PlaceInput!, $month: String!) { startPayRun(at: $at, month: $month) }`
const AGAIN = `mutation($at: PlaceInput!, $id: ID!) { recalculatePayRun(at: $at, id: $id) }`
const DISCARD = `mutation($at: PlaceInput!, $id: ID!) { discardPayRun(at: $at, id: $id) }`
const SUBMIT = `mutation($at: PlaceInput!, $id: ID!) { submitPayRun(at: $at, id: $id) }`
const WITHDRAW = `mutation($at: PlaceInput!, $id: ID!) { withdrawPayRun(at: $at, id: $id) }`
const RUN = `query($at: PlaceInput!, $id: ID!) { payRun(at: $at, id: $id) { status people gross net cost leftOut warned pf esi professionalTax incomeTax unpaid payments { amount people } } }`
const SLIPS = `query($at: PlaceInput!, $runId: ID!, $search: String) { payslips(at: $at, runId: $runId, search: $search) { rows { id name gross deductions net warnings isPaid } total } }`
const SLIP = `query($at: PlaceInput!, $id: ID!) { payslip(at: $at, id: $id) { name net lines { label amount } } }`
const MY_SLIPS = `query($at: PlaceInput!) { myPayslips(at: $at) { id month net isPaid } }`
const MY_SLIP = `query($at: PlaceInput!, $id: ID!) { myPayslip(at: $at, id: $id) { name net warnings lines { kind label amount } year { gross } profile { accountEnd } } }`
const PAID = `mutation($at: PlaceInput!, $runId: ID!, $values: SalaryPaymentInput!) { recordSalaryPayment(at: $at, runId: $runId, values: $values) }`
const FILE = `mutation($at: PlaceInput!, $runId: ID!, $kind: PayFileKind!) { makePayFile(at: $at, runId: $runId, kind: $kind) { name content people missing } }`
const DECIDE = `mutation($at: PlaceInput!, $id: ID!, $approve: Boolean!, $comment: String!) { decideApproval(at: $at, id: $id, approve: $approve, comment: $comment) }`
const RULE = `mutation($at: PlaceInput!, $kind: String!, $name: String!, $conditions: RuleDocument!, $steps: RuleDocument!) { saveApprovalRule(at: $at, kind: $kind, name: $name, active: true, conditions: $conditions, steps: $steps) }`
const ACCOUNTS = `query($at: PlaceInput!, $on: Day!) { accounts(at: $at, on: $on) { id name } }`
const REPORT = `query($at: PlaceInput!, $request: ReportInput!) { report(at: $at, request: $request) { tables { rows { kind cells } } } }`

// Three months that are over, the oldest first. Nobody checks in, so nobody was absent.
const start = startOfMonth(TODAY)
const [FIRST, SECOND, THIRD] = [-3, -2, -1].map((back) =>
  addMonths(start, back).slice(0, 7)
)

let place: TestOrganisation
let payroll: Person
let divya: Person
let ids: { divya: string; arun: string; selvi: string }
let bank: string
let parts: { basic: string; hra: string }

const send = (person: Person, query: string, variables: object = {}) =>
  person.browser.send(query, { at: place.at, ...variables })
const run = <Value>(query: string, variables: object = {}, person = payroll) =>
  person.browser.do<Value>(query, { at: place.at, ...variables })

const salary = (basic: number, hra = 0, startsOn = "2020-01-01") => ({
  startsOn,
  reason: "Agreed salary",
  lines: [
    { componentId: parts.basic, amount: rupees(basic) },
    ...(hra ? [{ componentId: parts.hra, amount: rupees(hra) }] : []),
  ],
})
const profile = (more: object = {}) => ({
  ifsc: "",
  uan: "",
  esiNumber: "",
  pf: true,
  pfOnAll: false,
  pension: true,
  esi: true,
  professionalTax: true,
  disabled: false,
  ...more,
})
const settings = (more: object = {}) => ({
  pfOn: true,
  pfCode: "TNMAS0012345",
  esiOn: true,
  esiCode: "",
  taxOn: true,
  tan: "",
  overtimePercent: 0,
  taxPlaces: [],
  ...more,
})
const slipOf = async (runId: string, search: string) =>
  (
    await run<{ rows: { id: string; gross: number; net: number; warnings: string[] }[] }>(
      SLIPS,
      { runId, search }
    )
  ).rows[0]

/** What the books say about an account of this organisation, as debits less credits. */
async function balance(key: string): Promise<number> {
  let amount = 0
  await superuser(async (client) => {
    const { rows } = await client.query(
      `select coalesce(sum(l.debit - l.credit), 0)::float8 as amount from journal_lines l
       join accounts a on a.id = l.account_id join organisations o on o.id = l.org_id
       where o.slug = $1 and a.system_key = $2`,
      [place.slug, key]
    )
    amount = rows[0].amount
  })
  return amount
}

async function waitingRequest(kind: string): Promise<string> {
  let id = ""
  await superuser(async (client) => {
    const { rows } = await client.query(
      `select r.id from approval_requests r join organisations o on o.id = r.org_id
       where o.slug = $1 and r.kind = $2 and r.status = 'waiting'`,
      [place.slug, kind]
    )
    id = rows[0]?.id
  })
  return id
}

beforeAll(async () => {
  place = await createOrganisation("Payroll Test")
  payroll = await join(place, "Payroll", undefined, "Paul Payroll")
  divya = await join(place, "Employee", "chennai", "Divya K")
  const { browser } = place.owner
  const add = (name: string, more: object = {}) =>
    browser.do<string>(ADD, {
      at: place.at,
      values: {
        name,
        email: "",
        phone: "",
        address: "",
        emergencyName: "",
        emergencyPhone: "",
        branchId: place.branchId("chennai"),
        jobTitle: "Assistant",
        code: "",
        joinedOn: "2020-01-01",
        ...more,
      },
    })
  ids = {
    divya: await add("Divya K", { email: divya.email }),
    arun: await add("Arun P"),
    selvi: await add("Selvi P", { branchId: place.branchId("madurai") }),
  }
  await add("Paul Payroll", { email: payroll.email })
  const accounts = await browser.do<{ id: string; name: string }[]>(ACCOUNTS, {
    at: place.at,
    on: TODAY,
  })
  bank = accounts.find((account) => account.name === "Bank")!.id
  const setup = await run<{ components: { id: string; name: string }[] }>(SETUP)
  const find = (name: string) => setup.components.find((entry) => entry.name === name)!.id
  parts = { basic: find("Basic"), hra: find("House rent allowance") }
})

let first: string

describe("before the first payroll", () => {
  it("needs closed attendance, settings and salaries, in that order of help", async () => {
    expect((await send(payroll, START, { month: FIRST })).error?.message).toContain(
      "payroll settings first"
    )
    await run(SAVE_SETTINGS, { values: settings() })
    expect((await send(payroll, START, { month: FIRST })).error?.message).toContain(
      "Close the attendance"
    )
    for (const month of [FIRST, SECOND, THIRD]) await run(CLOSE, { month })
    expect((await send(payroll, START, { month: FIRST })).error?.message).toContain(
      "Nobody has a salary"
    )
    expect(await run(PAYROLL)).toMatchObject({
      readyMonth: FIRST,
      isSetUp: true,
      runs: [],
    })
  })

  it("lets nobody change their own salary, except an owner", async () => {
    let own = ""
    await superuser(async (client) => {
      own = (
        await client.query(`select id from employees where user_id = $1`, [payroll.id])
      ).rows[0].id
    })
    for (const [query, variables] of [
      [SALARY, { employeeId: own, values: salary(90_000) }],
      [
        EXTRA,
        {
          values: {
            employeeId: own,
            month: FIRST,
            kind: "bonus",
            label: "",
            amount: 100,
          },
        },
      ],
      [PROFILE, { employeeId: own, values: profile() }],
    ] as const)
      expect((await send(payroll, query, variables)).error?.message).toContain(
        "your own pay"
      )
  })

  it("keeps bank and tax numbers encrypted, and out of the history", async () => {
    const numbers = {
      pan: "ABCDE1234F",
      accountNumber: "501002233445",
      ifsc: "HDFC0001234",
      uan: "100000000001",
      esiNumber: "3100000001",
    }
    const wrong = await send(payroll, PROFILE, {
      employeeId: ids.divya,
      values: profile({ accountNumber: "501002233445" }),
    })
    expect(wrong.error?.field).toBe("ifsc")
    await run(PROFILE, { employeeId: ids.divya, values: profile(numbers) })
    // Saving again without the numbers keeps them.
    await run(PROFILE, {
      employeeId: ids.divya,
      values: profile({ ...numbers, pan: null, accountNumber: "" }),
    })
    expect(await run(PERSON, { employeeId: ids.divya })).toMatchObject({
      profile: { hasPan: true, panEnd: "234F", hasAccount: true, accountEnd: "3445" },
    })
    await superuser(async (client) => {
      const { rows } = await client.query(
        `select p::text || (select string_agg(l::text, '') from audit_log l where l.entity_id = p.employee_id) as text
         from pay_profiles p where employee_id = $1`,
        [ids.divya]
      )
      expect(rows[0].text).toContain("3445")
      for (const secret of [
        "ABCDE1234F",
        "501002233445",
        Buffer.from("501002233445").toString("hex"),
      ])
        expect(rows[0].text).not.toContain(secret)
    })
  })
})

describe("a payroll", () => {
  it("is calculated for everyone with a salary, and names the others", async () => {
    await run(SALARY, { employeeId: ids.divya, values: salary(15_000, 9_000) })
    await run(SALARY, { employeeId: ids.arun, values: salary(14_00_000, 6_00_000) })
    await run(SALARY, { employeeId: ids.selvi, values: salary(20_000) })
    first = await run<string>(START, { month: FIRST })
    const found = await run<Record<string, unknown>>(RUN, { id: first })
    expect(found).toMatchObject({
      status: "draft",
      people: 3,
      gross: rupees(20_44_000),
      leftOut: ["Paul Payroll"],
    })
    // Basic 15,000: PF 1,800 and ESI 113.
    expect(await slipOf(first, "Divya")).toMatchObject({
      net: rupees(24_000 - 1_800 - 113),
    })
    expect((await slipOf(first, "Selvi")).warnings.slice(0, 3)).toEqual([
      "The bank account is missing.",
      "The UAN for PF is missing.",
      "The ESI number is missing.",
    ])
    expect((await slipOf(first, "Arun")).warnings.join()).toContain("no PAN")
    expect((await send(payroll, START, { month: SECOND })).error?.message).toContain(
      "Finish the payroll of"
    )
  })

  it("is hidden from everyone who may not see it", async () => {
    const slip = await slipOf(first, "Divya")
    const [hr, manager, accountant] = [
      await join(place, "HR"),
      await join(place, "Branch manager", "chennai"),
      await join(place, "Accountant", "madurai"),
    ]
    for (const person of [hr, manager, divya])
      for (const [query, variables] of [
        [PERSON, { employeeId: ids.divya }],
        [SLIP, { id: slip.id }],
        [PAYROLL, {}],
        [RUN, { id: first }],
        [SLIPS, { runId: first }],
        [SETUP, {}],
        [SALARY, { employeeId: ids.arun, values: salary(1) }],
        [START, { month: SECOND }],
        [FILE, { runId: first, kind: "bank" }],
      ] as const)
        expect(
          (await send(person, query, variables)).error?.code,
          query.slice(0, 60)
        ).toBe("NOT_ALLOWED")
    // Someone who may see salaries in Madurai sees nobody of Chennai, and changes nothing.
    expect(
      (await send(accountant, PERSON, { employeeId: ids.selvi })).error
    ).toBeUndefined()
    expect((await send(accountant, PERSON, { employeeId: ids.divya })).error?.code).toBe(
      "NOT_FOUND"
    )
    expect((await send(accountant, SLIP, { id: slip.id })).error?.code).toBe("NOT_FOUND")
    expect(
      (await send(accountant, SALARY, { employeeId: ids.selvi, values: salary(1) })).error
        ?.code
    ).toBe("NOT_ALLOWED")
    // A draft is not for the person yet, also not through their own page.
    expect(await run(MY_SLIPS, {}, divya)).toEqual([])
    expect((await send(divya, MY_SLIP, { id: slip.id })).error?.code).toBe("NOT_FOUND")
    const stranger = await createOrganisation("Pay Strangers")
    const reply = await stranger.owner.browser.send(SLIP, {
      at: stranger.at,
      id: slip.id,
    })
    expect(reply.error?.code).toBe("NOT_FOUND")
  })

  it("does not exist for other code, even inside the right organisation", async () => {
    let orgId = ""
    await superuser(async (client) => {
      orgId = (
        await client.query(`select id from organisations where slug = $1`, [place.slug])
      ).rows[0].id
    })
    await asDatabaseUser(process.env.DATABASE_URL!, async (client) => {
      await client.query("begin")
      await client.query(
        `select set_config('app.org_id', $1, true), set_config('app.branch_ids', 'all', true), set_config('app.user_id', $2, true)`,
        [orgId, place.owner.id]
      )
      for (const table of [
        "payslips",
        "pay_runs",
        "salaries",
        "pay_profiles",
        "staff_loans",
        "pay_extras",
        "tax_declarations",
      ])
        expect((await client.query(`select * from ${table}`)).rows, table).toEqual([])
      await client.query(`select set_config('app.pay', 'on', true)`)
      expect((await client.query(`select * from payslips`)).rows).toHaveLength(3)
      await client.query("rollback")
    })
  })

  it("has to be calculated again when something changed", async () => {
    const values = {
      employeeId: ids.selvi,
      month: FIRST,
      kind: "bonus",
      label: "Festival bonus",
      amount: rupees(5_000),
    }
    await run(EXTRA, { values })
    expect((await send(payroll, SUBMIT, { id: first })).error?.message).toContain(
      "Something changed"
    )
    await run(AGAIN, { id: first })
    expect((await slipOf(first, "Selvi")).gross).toBe(rupees(25_000))
  })

  it("waits for an approval that nobody gives themselves", async () => {
    await run(
      RULE,
      {
        kind: "payroll",
        name: "An owner approves payroll",
        conditions: [],
        steps: [{ approvers: [{ type: "owner" }], needs: "one", timeLimit: null }],
      },
      place.owner
    )
    await forgetProof(payroll)
    expect((await send(payroll, SUBMIT, { id: first })).error?.code).toBe(
      "PROOF_REQUIRED"
    )
    // The owner proved it already, and is the only one who may decide. So the owner cannot ask.
    expect((await send(place.owner, SUBMIT, { id: first })).error?.message).toContain(
      "nobody except you"
    )
  })
})

describe("finishing", () => {
  let second: Person
  beforeAll(async () => {
    second = await join(place, "Payroll", undefined, "Petra Payroll")
  })
  const submit = (id: string) => send(second, SUBMIT, { id })

  it("is approved, posted and told to the people", async () => {
    expect((await submit(first)).data?.submitPayRun).toBe("approval")
    expect((await send(second, AGAIN, { id: first })).error?.message).toContain(
      "Only a draft"
    )
    expect(
      (
        await send(second, EXTRA, {
          values: {
            employeeId: ids.arun,
            month: FIRST,
            kind: "bonus",
            label: "",
            amount: 100,
          },
        })
      ).error?.message
    ).toContain("already in approval or finished")
    await run(WITHDRAW, { id: first }, second)
    expect((await submit(first)).data?.submitPayRun).toBe("approval")
    const id = await waitingRequest("payroll")
    expect(
      (await send(second, DECIDE, { id, approve: true, comment: "Checked" })).error?.code
    ).toBe("NOT_ALLOWED")
    const decided = await send(place.owner, DECIDE, {
      id,
      approve: true,
      comment: "Checked",
    })
    expect(decided.error).toBeUndefined()

    const found = await run<Record<string, number>>(RUN, { id: first }, second)
    expect(found).toMatchObject({ status: "finished", unpaid: found.net })
    expect(await balance("salaries_payable")).toBe(-found.net)
    expect(await balance("pf_esi_payable")).toBe(-(found.pf + found.esi))
    expect(await balance("tds_payable")).toBe(-found.incomeTax)
    expect(await balance("salaries")).toBe(found.gross)
    expect((await balance("salaries")) + (await balance("employer_contributions"))).toBe(
      found.cost
    )
    expect(await balance("between_branches")).toBe(0)
  })

  it("balances the books of each branch", () =>
    superuser(async (client) => {
      const { rows } = await client.query(
        `select l.branch_id, sum(l.debit - l.credit)::float8 as difference from journal_lines l
         join organisations o on o.id = l.org_id where o.slug = $1 group by l.branch_id`,
        [place.slug]
      )
      expect(rows.length).toBeGreaterThan(1)
      for (const row of rows) expect(row.difference).toBe(0)
    }))

  it("shows people their own payslip, and never another one", async () => {
    const [mine] = await run<{ id: string; net: number }[]>(MY_SLIPS, {}, divya)
    expect(mine).toMatchObject({ month: FIRST, net: rupees(22_087), isPaid: false })
    const slip = await run<{ year: { gross: number } }>(MY_SLIP, { id: mine.id }, divya)
    expect(slip).toMatchObject({
      name: "Divya K",
      warnings: [],
      profile: { accountEnd: "3445" },
      year: { gross: rupees(24_000) },
    })
    const other = await slipOf(first, "Arun")
    expect((await send(divya, MY_SLIP, { id: other.id })).error?.code).toBe("NOT_FOUND")
    await superuser(async (client) => {
      const { rows } = await client.query(
        `select count(*)::int as count from email_outbox where kind = 'payslip'`
      )
      expect(rows[0].count).toBeGreaterThan(0)
    })
  })

  it("can never be changed again, not even in the database", async () => {
    for (const [query, variables] of [
      [AGAIN, { id: first }],
      [DISCARD, { id: first }],
      [SUBMIT, { id: first }],
      [SALARY, { employeeId: ids.arun, values: salary(1, 0, `${FIRST}-10`) }],
      [REOPEN, { month: FIRST, reason: "Try" }],
      [START, { month: FIRST }],
    ] as const)
      expect((await send(second, query, variables)).error?.code, query.slice(0, 50)).toBe(
        "CONFLICT"
      )
    await superuser(async (client) => {
      const fails = (query: string, message: RegExp) =>
        expect(client.query(query, [first])).rejects.toThrow(message)
      await fails(
        `update payslips set net = net + 1, gross = gross + 1, cost = cost + 1 where run_id = $1`,
        /./
      )
      await fails(
        `update payslips set finished = false where run_id = $1`,
        /finished payslip/
      )
      await fails(`delete from payslips where run_id = $1`, /belongs to its payroll/)
      await fails(`update pay_runs set net = 0 where id = $1`, /finished payroll/)
      await fails(`delete from pay_runs where id = $1`, /only be added/)
    })
  })

  it("pays each salary once, also when two people record it together", async () => {
    const { rows } = await run<{ rows: { id: string }[] }>(
      SLIPS,
      { runId: first },
      second
    )
    const values = {
      payslipIds: rows.slice(0, 2).map((row) => row.id),
      date: TODAY,
      accountId: bank,
    }
    const before = await balance("bank")
    const replies = await Promise.all(
      [1, 2, 3].map(() => send(second, PAID, { runId: first, values }))
    )
    expect(replies.filter((reply) => !reply.error)).toHaveLength(1)
    const half = await run<{ unpaid: number; payments: { amount: number }[] }>(
      RUN,
      { id: first },
      second
    )
    expect(half.payments).toHaveLength(1)
    expect(await balance("salaries_payable")).toBe(-half.unpaid)
    expect(await balance("bank")).toBe(before - half.payments[0].amount)
    await run(
      PAID,
      { runId: first, values: { ...values, payslipIds: [rows[2].id] } },
      second
    )
    expect(await balance("salaries_payable")).toBe(0)
    expect(await run(MY_SLIPS, {}, divya)).toMatchObject([{ isPaid: true }])
  })

  it("makes files with whole numbers only for payroll, with proof and a trace", async () => {
    const pf = await run<{ content: string; missing: string[] }>(
      FILE,
      { runId: first, kind: "pf" },
      second
    )
    expect(pf.content).toBe(
      "100000000001#~#DIVYA K#~#24000#~#15000#~#15000#~#15000#~#1800#~#1250#~#550#~#0#~#0"
    )
    expect(pf.missing).toEqual(["Arun P", "Selvi P"])
    const esi = await run<{ content: string }>(
      FILE,
      { runId: first, kind: "esi" },
      second
    )
    expect(esi.content).toContain("3100000001,Divya K,")
    await forgetProof(second)
    expect((await send(second, FILE, { runId: first, kind: "bank" })).error?.code).toBe(
      "PROOF_REQUIRED"
    )
    await superuser(async (client) => {
      const { rows } = await client.query(
        `select count(*)::int as count from audit_log l join organisations o on o.id = l.org_id
         where o.slug = $1 and l.action = 'payroll.file'`,
        [place.slug]
      )
      expect(rows[0].count).toBe(2)
    })
  })

  it("gives the figures of a quarter with each PAN, and asks who is there", async () => {
    const TDS = `mutation($at: PlaceInput!, $year: Int!, $quarter: Int!) { tdsFile(at: $at, year: $year, quarter: $quarter) }`
    const month = Number(FIRST.slice(5, 7))
    const values = {
      // Financial years start in April, and their first quarter too.
      year: Number(FIRST.slice(0, 4)) - (month < 4 ? 1 : 0),
      quarter: Math.floor(((month + 8) % 12) / 3) + 1,
    }
    await forgetProof(second)
    expect((await send(second, TDS, values)).error?.code).toBe("PROOF_REQUIRED")
    // The owner has only just signed in.
    const content = await run<string>(TDS, values, place.owner)
    expect(content).toContain("Divya K,ABCDE1234F,")
    expect(content).toContain("PANNOTAVBL")
  })
})

describe("the following months", () => {
  let third: Person
  let next: string
  beforeAll(async () => {
    third = await join(place, "Payroll", undefined, "Pia Payroll")
  })
  const finish = async (id: string) => {
    expect((await send(third, SUBMIT, { id })).data?.submitPayRun).toBe("approval")
    const reply = await send(place.owner, DECIDE, {
      id: await waitingRequest("payroll"),
      approve: true,
      comment: "Checked",
    })
    expect(reply.error).toBeUndefined()
  }

  it("takes back loans, unpaid leave and earlier tax", async () => {
    const day = `${SECOND}-04`
    const loan = {
      employeeId: ids.divya,
      givenOn: day,
      amount: rupees(3_000),
      monthly: rupees(2_000),
      accountId: bank,
      note: "",
    }
    await run(LOAN, { values: loan }, third)
    expect(await balance("staff_loans")).toBe(rupees(3_000))
    await run(
      DECLARE,
      {
        employeeId: ids.arun,
        values: { regime: "new", deductions: 0, earlierIncome: 0, earlierTax: 0 },
      },
      third
    )
    next = await run<string>(START, { month: SECOND }, third)
    expect((await slipOf(next, "Divya")).net).toBe(rupees(22_087 - 2_000))
    await finish(next)
    expect(await balance("staff_loans")).toBe(rupees(1_000))
  })

  it("does not take a loan twice when it was paid back in the meantime", async () => {
    const last = await run<string>(START, { month: THIRD }, third)
    expect((await slipOf(last, "Divya")).net).toBe(rupees(22_087 - 1_000))
    expect((await send(third, SUBMIT, { id: last })).data?.submitPayRun).toBe("approval")
    const { loans } = await run<{ loans: { id: string; left: number }[] }>(
      PERSON,
      { employeeId: ids.divya },
      third
    )
    expect(loans).toMatchObject([{ left: rupees(1_000) }])
    await run(RECEIVE, { id: loans[0].id, date: TODAY, accountId: bank }, third)
    const id = await waitingRequest("payroll")
    const refused = await send(place.owner, DECIDE, {
      id,
      approve: true,
      comment: "Checked",
    })
    expect(refused.error?.message).toContain("A loan was paid back")
    expect(await balance("staff_loans")).toBe(0)
    await run(WITHDRAW, { id: last }, third)
    await run(AGAIN, { id: last }, third)
    expect((await slipOf(last, "Divya")).net).toBe(rupees(22_087))
    // A bonus either is in the payroll or is refused, when both happen at the same moment.
    const bonus = {
      employeeId: ids.selvi,
      month: THIRD,
      kind: "bonus",
      label: "",
      amount: rupees(700),
    }
    const [sent, added] = await Promise.all([
      send(third, SUBMIT, { id: last }),
      send(third, EXTRA, { values: bonus }),
    ])
    expect(Boolean(sent.error) && Boolean(added.error)).toBe(false)
    if (sent.error) await run(AGAIN, { id: last }, third)
    const gross = (await slipOf(last, "Selvi")).gross
    expect(gross).toBe(rupees(added.error ? 20_000 : 20_700))
  })

  it("reports what the payslips say, to whoever may see salaries", async () => {
    const request = (id: string) => ({
      request: { id, from: `${FIRST}-01`, to: endOfMonth(`${SECOND}-01`), view: "one" },
    })
    type Reply = { tables: { rows: { kind: string; cells: (string | number)[] }[] }[] }
    const total = async (id: string) =>
      (await run<Reply>(REPORT, request(id), third)).tables[0].rows.at(-1)!.cells
    const [one, two] = [
      await run<Record<string, number>>(RUN, { id: first }, third),
      await run<Record<string, number>>(RUN, { id: next }, third),
    ]
    const register = await total("payrollRegister")
    expect([register[4], register[11], register[12]]).toEqual([
      one.gross + two.gross,
      one.net + two.net,
      one.cost + two.cost,
    ])
    expect((await total("pfReport"))[10]).toBe(one.pf + two.pf)
    expect((await total("esiReport"))[7]).toBe(one.esi + two.esi)
    expect((await total("salaryTaxReport"))[5]).toBe(one.incomeTax + two.incomeTax)
    expect((await total("payrollCost"))[5]).toBe(one.cost + two.cost)
    const manager = await join(place, "Branch manager", "chennai")
    expect((await send(manager, REPORT, request("payrollRegister"))).error?.code).toBe(
      "NOT_ALLOWED"
    )
  })

  it("asks for approval of a raise, and uses it only then", async () => {
    const other = await createOrganisation("Raises")
    const people = {
      hr: await join(other, "Payroll"),
      boss: other.owner,
    }
    const at = other.at
    const employeeId = await people.boss.browser.do<string>(ADD, {
      at,
      values: {
        name: "Ravi",
        email: "",
        phone: "",
        address: "",
        emergencyName: "",
        emergencyPhone: "",
        branchId: other.branchId("chennai"),
        jobTitle: "Clerk",
        code: "",
        joinedOn: "2020-01-01",
      },
    })
    await people.boss.browser.do(RULE, {
      at,
      kind: "salary",
      name: "Raises",
      conditions: [{ fact: "amount", is: "above", paise: rupees(20_000) }],
      steps: [{ approvers: [{ type: "owner" }], needs: "one", timeLimit: null }],
    })
    const { components } = await people.hr.browser.do<{ components: { id: string }[] }>(
      SETUP,
      { at }
    )
    const values = (amount: number, startsOn: string) => ({
      startsOn,
      reason: "Raise",
      lines: [{ componentId: components[0].id, amount: rupees(amount) }],
    })
    const small = await people.hr.browser.do<{ status: string }>(SALARY, {
      at,
      employeeId,
      values: values(18_000, "2020-01-01"),
    })
    expect(small.status).toBe("approved")
    const large = await people.hr.browser.do<{ id: string; status: string }>(SALARY, {
      at,
      employeeId,
      values: values(30_000, addDays(TODAY, 1)),
    })
    expect(large.status).toBe("approval")
    await people.hr.browser.do(REMOVE_SALARY, { at, id: large.id })
    const pay = await people.hr.browser.do<{ salaries: { total: number }[] }>(PERSON, {
      at,
      employeeId,
    })
    expect(pay.salaries.map((entry) => entry.total)).toEqual([rupees(18_000)])
  })
})

it("takes unpaid leave off the pay, also where nobody checks in", async () => {
  const other = await createOrganisation("Leave Only")
  const { browser } = other.owner
  const at = other.at
  const employeeId = await browser.do<string>(ADD, {
    at,
    values: {
      name: "Uma",
      email: "",
      phone: "",
      address: "",
      emergencyName: "",
      emergencyPhone: "",
      branchId: other.branchId("chennai"),
      jobTitle: "Clerk",
      code: "",
      joinedOn: "2020-01-01",
    },
  })
  const { leaveTypes } = await browser.do<{
    leaveTypes: { id: string; paid: boolean }[]
  }>(LEAVE_TYPES, { at })
  let monday = `${THIRD}-01`
  while (new Date(monday).getUTCDay() !== 1) monday = addDays(monday, 1)
  await browser.do(ENTER_LEAVE, {
    at,
    employeeId,
    values: {
      leaveTypeId: leaveTypes.find((type) => !type.paid)!.id,
      from: monday,
      to: addDays(monday, 1),
      part: "whole",
      reason: "Travel",
    },
  })
  await browser.do(CLOSE, { at, month: THIRD })
  await browser.do(SAVE_SETTINGS, {
    at,
    values: settings({ pfOn: false, esiOn: false, taxOn: false }),
  })
  const { components } = await browser.do<{ components: { id: string }[] }>(SETUP, { at })
  const length = Number(endOfMonth(`${THIRD}-01`).slice(8))
  await browser.do(SALARY, {
    at,
    employeeId,
    values: {
      startsOn: "2020-01-01",
      reason: "Agreed",
      lines: [{ componentId: components[0].id, amount: rupees(1_000 * length) }],
    },
  })
  const id = await browser.do<string>(START, { at, month: THIRD })
  // Without a rule for payroll it is finished at once.
  expect(await browser.do(SUBMIT, { at, id })).toBe("finished")
  expect(await browser.do(RUN, { at, id })).toMatchObject({
    gross: rupees(1_000 * (length - 2)),
    net: rupees(1_000 * (length - 2)),
  })
})

it("lets only the right people change rates, and checks them", async () => {
  const { rules } = await run<{
    rules: {
      kind: string
      place: string
      startsOn: string
      values: Record<string, number>
    }[]
  }>(SETUP)
  const pf = rules.find((rule) => rule.kind === "pf")!
  expect(pf).toMatchObject({ startsOn: "2026-09-17", values: { limit: rupees(25_000) } })
  const rule = {
    kind: "pf",
    place: "",
    startsOn: "2030-01-01",
    values: { ...pf.values, limit: rupees(30_000) },
  }
  expect((await send(divya, SAVE_RULE, { rule })).error?.code).toBe("NOT_ALLOWED")
  expect(
    (await send(place.owner, SAVE_RULE, { rule: { ...rule, values: { limit: -1 } } }))
      .error?.code
  ).toBe("INVALID")
  expect((await send(place.owner, SAVE_RULE, { rule })).error).toBeUndefined()
})
