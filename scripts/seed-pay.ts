import { eq } from "drizzle-orm"
import { accounts, employees, payslips } from "@/server/db/schema"
import { inWorkspace, type Workspace } from "@/server/modules/access/workspace"
import {
  closeMonth,
  correctDay,
  loadMonth,
} from "@/server/modules/attendance/attendance.service"
import { openPay } from "@/server/modules/payroll/open-pay"
import { recordSalaryPayment } from "@/server/modules/payroll/pay-out.service"
import { startRun, submitRun } from "@/server/modules/payroll/pay-run.service"
import {
  saveDeclaration,
  saveProfile,
  setSalary,
} from "@/server/modules/payroll/salaries.service"
import {
  findSettings,
  listComponents,
  savePaySettings,
} from "@/server/modules/payroll/settings.service"
import type { Session } from "@/server/security/sessions"
import {
  addDays,
  addMonths,
  endOfMonth,
  startOfMonth,
  todayInIndia,
} from "@/shared/dates"
import { toPaise } from "@/shared/money"

const ORGANISATION = "meenakshi-textiles"
const CLIENT = { ip: null, userAgent: "Sample data" }
const MONTH = startOfMonth(addMonths(todayInIndia(), -2)).slice(0, 7)

/** Rupees in a full month. Everyone else of the sample employees has no salary yet. */
const SALARIES: Record<string, number> = {
  "Priya Raman": 1_60_000,
  "Karthik S": 62_000,
  "Divya Krishnan": 34_000,
  "Arun Prakash": 24_000,
  "Fathima Begum": 28_000,
  "Joseph Raj": 19_500,
  "Mohan Das": 18_000,
  "Selvi P": 45_000,
  "Ramesh Babu": 20_000,
  "Kavya Rao": 48_000,
}

/** Adds made-up salaries and one finished payroll, unless payroll is already in use. */
export async function addPay(owner: Session) {
  const work = <Result>(job: (workspace: Workspace) => Promise<Result>) =>
    inWorkspace(owner, CLIENT, { organisation: ORGANISATION }, "member", job)
  const people = await work(async (workspace) => {
    if (!workspace.access.isOwner || (await findSettings(workspace))) return []
    return workspace.tx.select().from(employees)
  }).catch(() => [])
  const paid = people.filter((person) => person.name in SALARIES)
  if (paid.length < Object.keys(SALARIES).length) return

  await work(async (workspace) => {
    const branch = (slug: string) =>
      workspace.access.branches.find((entry) => entry.slug === slug)!.id
    await savePaySettings(workspace, {
      pfOn: true,
      pfCode: "TNMAS0000001",
      esiOn: true,
      esiCode: "",
      taxOn: true,
      tan: "",
      overtimePercent: 0,
      taxPlaces: [
        { branchId: branch("chennai"), place: "Tamil Nadu, Greater Chennai" },
        { branchId: branch("bengaluru"), place: "Karnataka" },
      ],
    })
    const pay = await openPay(workspace, "salary.edit")
    const [basic, , rent, , special] = await listComponents(pay)
    let number = 0
    for (const { id, name, joinedOn } of paid) {
      number++
      const total = toPaise(SALARIES[name])
      await setSalary(pay, id, {
        startsOn: joinedOn,
        reason: "Agreed when joining",
        lines: [
          { componentId: basic.id, amount: total * 0.5 },
          { componentId: rent.id, amount: total * 0.2 },
          { componentId: special.id, amount: total * 0.3 },
        ],
      })
      // Made-up numbers of the right shape. One person has none, to show what is missing.
      const digits = String(number).padStart(3, "0")
      const isMissing = name === "Ramesh Babu"
      await saveProfile(pay, id, {
        pan: isMissing ? null : `AAAPA0${digits}A`,
        accountNumber: isMissing ? null : `999000000${digits}`,
        ifsc: isMissing ? "" : "TEST0000001",
        uan: isMissing ? "" : `999999999${digits}`,
        esiNumber: isMissing ? "" : `9999999${digits}`,
        pf: true,
        pfOnAll: false,
        pension: true,
        esi: true,
        professionalTax: true,
        disabled: false,
      })
      await saveDeclaration(pay, id, {
        regime: "new",
        deductions: 0,
        earlierIncome: total * 6,
        earlierTax: 0,
      })
    }
  })

  // Closing needs every check-out, so the forgotten ones are filled in first.
  await work(async (workspace) => {
    const months = await loadMonth(workspace, people, MONTH)
    for (const [id, { days }] of months)
      for (const day of days.filter((entry) => entry.kind === "missing"))
        await correctDay(workspace, id, {
          date: day.date,
          cameAt: 9 * 60 + 30,
          leftAt: 18 * 60 + 30,
          reason: "Forgot to check out",
        })
    await closeMonth(workspace, MONTH)
  })
  await work(async (workspace) => {
    const pay = await openPay(workspace, "payroll.edit")
    const id = await startRun(pay, MONTH)
    if ((await submitRun(pay, id)) !== "finished") return
    const slips = await pay.tx
      .select({ id: payslips.id, net: payslips.net })
      .from(payslips)
      .where(eq(payslips.runId, id))
    const [bank] = await pay.tx
      .select()
      .from(accounts)
      .where(eq(accounts.systemKey, "bank"))
    await recordSalaryPayment(pay, id, {
      payslipIds: slips.filter((slip) => slip.net > 0).map((slip) => slip.id),
      date: addDays(endOfMonth(`${MONTH}-01`), 1),
      accountId: bank.id,
    })
  })
  console.log("Added sample salaries and a finished payroll.")
}
