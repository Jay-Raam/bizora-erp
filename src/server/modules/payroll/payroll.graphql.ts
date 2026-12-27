import "server-only"
import { z } from "zod"
import { ALL_EXTRA_KINDS } from "@/shared/payroll/extras"
import {
  componentSchema,
  declarationSchema,
  extraSchema,
  loanSchema,
  monthSchema,
  paymentSchema,
  paySettingsSchema,
  profileSchema,
  salarySchema,
} from "@/shared/payroll/payroll.schema"
import { payRuleSchema, RULE_KINDS, type RuleKind } from "@/shared/payroll/rules.schema"
import type { PayslipLine as LineShape } from "../../db/schema"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import { definePage, defineSort } from "../../graphql/lists"
import { requireMe } from "../employees/employees.service"
import { openPay } from "./open-pay"
import * as payOut from "./pay-out.service"
import * as runs from "./pay-run.service"
import * as slips from "./payslips.service"
import * as salaries from "./salaries.service"
import * as settlement from "./settlement.service"
import * as tds from "./tds.service"
import * as setup from "./settings.service"

const id = z.uuid()
const at = { type: PlaceInput, required: true } as const

// ---------- Settings ----------

builder.scalarType("PayRuleDocument", {
  description: "Rates set by law. Their shape depends on the kind, see rules.schema.ts.",
  serialize: (value) => value,
  parseValue: (value) => value,
})

type Setup = Awaited<ReturnType<typeof setup.getPaySetup>>
const RuleKindEnum = builder.enumType("PayRuleKind", {
  values: Object.keys(RULE_KINDS) as RuleKind[],
})
const TaxPlace = builder
  .objectRef<{ branchId: string; place: string }>("TaxPlace")
  .implement({
    fields: (t) => ({
      branchId: t.exposeID("branchId"),
      place: t.exposeString("place"),
    }),
  })
const PaySettings = builder
  .objectRef<NonNullable<Setup["settings"]>>("PaySettings")
  .implement({
    fields: (t) => ({
      pfOn: t.exposeBoolean("pfOn"),
      pfCode: t.exposeString("pfCode"),
      esiOn: t.exposeBoolean("esiOn"),
      esiCode: t.exposeString("esiCode"),
      taxOn: t.exposeBoolean("taxOn"),
      tan: t.exposeString("tan"),
      overtimePercent: t.exposeInt("overtimePercent"),
      taxPlaces: t.expose("taxPlaces", { type: [TaxPlace] }),
    }),
  })
const PayComponent = builder
  .objectRef<Setup["components"][number]>("PayComponent")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      name: t.exposeString("name"),
      isWage: t.exposeBoolean("isWage"),
    }),
  })
const PayRule = builder.objectRef<Setup["rules"][number]>("PayRule").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    kind: t.expose("kind", { type: RuleKindEnum }),
    place: t.exposeString("place"),
    startsOn: t.expose("startsOn", { type: "Day" }),
    values: t.field({ type: "PayRuleDocument", resolve: (rule) => rule.values }),
  }),
})
const PaySetup = builder.objectRef<Setup>("PaySetup").implement({
  fields: (t) => ({
    settings: t.expose("settings", { type: PaySettings, nullable: true }),
    components: t.expose("components", { type: [PayComponent] }),
    rules: t.expose("rules", { type: [PayRule] }),
  }),
})
const TaxPlaceInput = builder.inputType("TaxPlaceInput", {
  fields: (t) => ({
    branchId: t.id({ required: true }),
    place: t.string({ required: true }),
  }),
})
const PaySettingsInput = builder.inputType("PaySettingsInput", {
  fields: (t) => ({
    pfOn: t.boolean({ required: true }),
    pfCode: t.string({ required: true }),
    esiOn: t.boolean({ required: true }),
    esiCode: t.string({ required: true }),
    taxOn: t.boolean({ required: true }),
    tan: t.string({ required: true }),
    overtimePercent: t.int({ required: true }),
    taxPlaces: t.field({ type: [TaxPlaceInput], required: true }),
  }),
})
const PayRuleInput = builder.inputType("PayRuleInput", {
  fields: (t) => ({
    kind: t.field({ type: RuleKindEnum, required: true }),
    place: t.string({ required: true }),
    startsOn: t.field({ type: "Day", required: true }),
    values: t.field({ type: "PayRuleDocument", required: true }),
  }),
})
const PayComponentInput = builder.inputType("PayComponentInput", {
  fields: (t) => ({
    name: t.string({ required: true }),
    isWage: t.boolean({ required: true }),
  }),
})

// ---------- One person ----------

type Pay = Awaited<ReturnType<typeof salaries.getPay>>
const TaxRegimeEnum = builder.enumType("TaxRegime", { values: ["new", "old"] as const })
const ExtraKindEnum = builder.enumType("ExtraKind", { values: ALL_EXTRA_KINDS })
const SalaryStatus = builder.enumType("SalaryStatus", {
  values: ["approval", "approved", "stopped"] as const,
})
const PayProfile = builder.objectRef<Pay["profile"]>("PayProfile").implement({
  description: "Only the last four characters of the PAN and the account number.",
  fields: (t) => ({
    hasPan: t.exposeBoolean("hasPan"),
    panEnd: t.exposeString("panEnd"),
    hasAccount: t.exposeBoolean("hasAccount"),
    accountEnd: t.exposeString("accountEnd"),
    ifsc: t.exposeString("ifsc"),
    uan: t.exposeString("uan"),
    esiNumber: t.exposeString("esiNumber"),
    pf: t.exposeBoolean("pf"),
    pfOnAll: t.exposeBoolean("pfOnAll"),
    pension: t.exposeBoolean("pension"),
    esi: t.exposeBoolean("esi"),
    professionalTax: t.exposeBoolean("professionalTax"),
    disabled: t.exposeBoolean("disabled"),
  }),
})
const SalaryLine = builder
  .objectRef<Pay["salaries"][number]["lines"][number]>("SalaryLine")
  .implement({
    fields: (t) => ({
      componentId: t.exposeID("componentId"),
      name: t.exposeString("name"),
      amount: t.expose("amount", { type: "Paise" }),
    }),
  })
const Salary = builder.objectRef<Pay["salaries"][number]>("Salary").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    startsOn: t.expose("startsOn", { type: "Day" }),
    total: t.expose("total", { type: "Paise" }),
    reason: t.exposeString("reason"),
    status: t.expose("status", { type: SalaryStatus }),
    lines: t.expose("lines", { type: [SalaryLine] }),
  }),
})
const Declaration = builder.objectRef<Pay["declaration"]>("TaxDeclaration").implement({
  fields: (t) => ({
    year: t.exposeString("year"),
    regime: t.expose("regime", { type: TaxRegimeEnum }),
    deductions: t.expose("deductions", { type: "Paise" }),
    earlierIncome: t.expose("earlierIncome", { type: "Paise" }),
    earlierTax: t.expose("earlierTax", { type: "Paise" }),
  }),
})
const StaffLoan = builder.objectRef<Pay["loans"][number]>("StaffLoan").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    givenOn: t.expose("givenOn", { type: "Day" }),
    amount: t.expose("amount", { type: "Paise" }),
    monthly: t.expose("monthly", { type: "Paise" }),
    left: t.field({ type: "Paise", resolve: (loan) => loan.amount - loan.paidBack }),
    note: t.exposeString("note"),
  }),
})
const PayExtra = builder.objectRef<Pay["extras"][number]>("PayExtra").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    month: t.exposeString("month"),
    kind: t.expose("kind", { type: ExtraKindEnum }),
    label: t.exposeString("label"),
    amount: t.expose("amount", { type: "Paise" }),
  }),
})
type SlipRowShape = Awaited<ReturnType<typeof slips.payslipsOf>>[number]
const PayslipOfPerson = builder.objectRef<SlipRowShape>("PayslipOfPerson").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    month: t.exposeString("month"),
    gross: t.expose("gross", { type: "Paise" }),
    net: t.expose("net", { type: "Paise" }),
    isPaid: t.exposeBoolean("isPaid"),
  }),
})
const PersonPay = builder
  .objectRef<Pay & { payslips: SlipRowShape[] }>("PersonPay")
  .implement({
    fields: (t) => ({
      profile: t.expose("profile", { type: PayProfile }),
      salaries: t.expose("salaries", { type: [Salary] }),
      declaration: t.expose("declaration", { type: Declaration }),
      loans: t.expose("loans", { type: [StaffLoan] }),
      extras: t.expose("extras", { type: [PayExtra] }),
      payslips: t.expose("payslips", { type: [PayslipOfPerson] }),
    }),
  })
const SalaryResult = builder
  .objectRef<Awaited<ReturnType<typeof salaries.setSalary>>>("SalaryResult")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      status: t.expose("status", { type: SalaryStatus }),
    }),
  })

const SalaryLineInput = builder.inputType("SalaryLineInput", {
  fields: (t) => ({
    componentId: t.id({ required: true }),
    amount: t.field({ type: "Paise", required: true }),
  }),
})
const SalaryInput = builder.inputType("SalaryInput", {
  fields: (t) => ({
    startsOn: t.field({ type: "Day", required: true }),
    lines: t.field({ type: [SalaryLineInput], required: true }),
    reason: t.string({ required: true }),
  }),
})
const PayProfileInput = builder.inputType("PayProfileInput", {
  fields: (t) => ({
    pan: t.string({ description: "Leave it out to keep the one that is saved." }),
    accountNumber: t.string({
      description: "Leave it out to keep the one that is saved.",
    }),
    ifsc: t.string({ required: true }),
    uan: t.string({ required: true }),
    esiNumber: t.string({ required: true }),
    pf: t.boolean({ required: true }),
    pfOnAll: t.boolean({ required: true }),
    pension: t.boolean({ required: true }),
    esi: t.boolean({ required: true }),
    professionalTax: t.boolean({ required: true }),
    disabled: t.boolean({ required: true }),
  }),
})
const TaxDeclarationInput = builder.inputType("TaxDeclarationInput", {
  fields: (t) => ({
    regime: t.field({ type: TaxRegimeEnum, required: true }),
    deductions: t.field({ type: "Paise", required: true }),
    earlierIncome: t.field({ type: "Paise", required: true }),
    earlierTax: t.field({ type: "Paise", required: true }),
  }),
})
const PayExtraInput = builder.inputType("PayExtraInput", {
  fields: (t) => ({
    employeeId: t.id({ required: true }),
    month: t.string({ required: true }),
    kind: t.field({ type: ExtraKindEnum, required: true }),
    label: t.string({ required: true }),
    amount: t.field({ type: "Paise", required: true }),
  }),
})
const StaffLoanInput = builder.inputType("StaffLoanInput", {
  fields: (t) => ({
    employeeId: t.id({ required: true }),
    givenOn: t.field({ type: "Day", required: true }),
    amount: t.field({ type: "Paise", required: true }),
    monthly: t.field({ type: "Paise", required: true }),
    accountId: t.id({ required: true }),
    note: t.string({ required: true }),
  }),
})

// ---------- Pay runs ----------

const PayRunStatus = builder.enumType("PayRunStatus", {
  values: ["draft", "approval", "finished", "discarded"] as const,
})
const PayRunRow = builder.objectRef<runs.PayRun>("PayRunRow").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    month: t.exposeString("month"),
    status: t.expose("status", { type: PayRunStatus }),
    people: t.exposeInt("people"),
    gross: t.expose("gross", { type: "Paise" }),
    net: t.expose("net", { type: "Paise" }),
    cost: t.expose("cost", { type: "Paise" }),
  }),
})
type PayrollShape = {
  runs: runs.PayRun[]
  next: Awaited<ReturnType<typeof runs.nextMonth>>
  isSetUp: boolean
}
const Payroll = builder.objectRef<PayrollShape>("Payroll").implement({
  fields: (t) => ({
    runs: t.expose("runs", { type: [PayRunRow] }),
    readyMonth: t.string({
      nullable: true,
      description: "The next month to pay, when its attendance is closed.",
      resolve: ({ next }) => next.ready,
    }),
    wantedMonth: t.string({ resolve: ({ next }) => next.wanted }),
    isSetUp: t.exposeBoolean("isSetUp"),
  }),
})
type RunShape = Awaited<ReturnType<typeof runs.getRun>> & {
  payments: Awaited<ReturnType<typeof payOut.listSalaryPayments>>
}
const SalaryPayment = builder
  .objectRef<RunShape["payments"][number]>("SalaryPayment")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      date: t.expose("date", { type: "Day" }),
      amount: t.expose("amount", { type: "Paise" }),
      people: t.exposeInt("people"),
      account: t.exposeString("account"),
    }),
  })
const PayRunType = builder.objectRef<RunShape>("PayRun").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    month: t.exposeString("month"),
    status: t.expose("status", { type: PayRunStatus }),
    people: t.exposeInt("people"),
    gross: t.expose("gross", { type: "Paise" }),
    net: t.expose("net", { type: "Paise" }),
    cost: t.expose("cost", { type: "Paise" }),
    leftOut: t.stringList({
      description: "Names of people who worked in this month but have no salary.",
      resolve: (run) => run.leftOut.map((person) => person.name),
    }),
    warned: t.exposeInt("warned"),
    pf: t.expose("pf", { type: "Paise" }),
    esi: t.expose("esi", { type: "Paise" }),
    professionalTax: t.expose("professionalTax", { type: "Paise" }),
    incomeTax: t.expose("incomeTax", { type: "Paise" }),
    unpaid: t.expose("unpaid", { type: "Paise" }),
    payments: t.expose("payments", { type: [SalaryPayment] }),
  }),
})

type RowShape = Awaited<ReturnType<typeof slips.listPayslips>>["rows"][number]
const PayslipRow = builder.objectRef<RowShape>("PayslipRow").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    employeeId: t.exposeID("employeeId"),
    name: t.exposeString("name"),
    code: t.exposeString("code"),
    branch: t.exposeString("branch"),
    gross: t.expose("gross", { type: "Paise" }),
    deductions: t.field({ type: "Paise", resolve: (slip) => slip.gross - slip.net }),
    net: t.expose("net", { type: "Paise" }),
    warnings: t.exposeStringList("warnings"),
    isPaid: t.boolean({ resolve: (slip) => slip.paymentId !== null || slip.net === 0 }),
  }),
})
const PayslipPage = definePage("PayslipPage", PayslipRow)
const PayslipSort = defineSort("Payslip", ["name", "net"])
const PayslipView = builder.enumType("PayslipView", { values: slips.PAYSLIP_VIEWS })

const LineKind = builder.enumType("PayslipLineKind", {
  values: ["earning", "deduction"] as const,
})
const PayslipLine = builder.objectRef<LineShape>("PayslipLine").implement({
  fields: (t) => ({
    kind: t.expose("kind", { type: LineKind }),
    label: t.exposeString("label"),
    amount: t.expose("amount", { type: "Paise" }),
  }),
})
type SlipShape = Awaited<ReturnType<typeof slips.getPayslip>>
const YearSoFar = builder.objectRef<SlipShape["year"]>("PayYearSoFar").implement({
  fields: (t) => ({
    gross: t.expose("gross", { type: "Paise" }),
    pf: t.expose("pf", { type: "Paise" }),
    incomeTax: t.expose("incomeTax", { type: "Paise" }),
    net: t.expose("net", { type: "Paise" }),
  }),
})
const PayslipType = builder.objectRef<SlipShape>("Payslip").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    runId: t.exposeID("runId"),
    employeeId: t.exposeID("employeeId"),
    month: t.exposeString("month"),
    name: t.exposeString("name"),
    code: t.exposeString("code"),
    jobTitle: t.exposeString("jobTitle"),
    department: t.exposeString("department", { nullable: true }),
    branch: t.exposeString("branch"),
    address: t.exposeString("address"),
    joinedOn: t.expose("joinedOn", { type: "Day" }),
    finished: t.exposeBoolean("finished"),
    employedHalves: t.exposeInt("employedHalves"),
    unpaidHalves: t.exposeInt("unpaidHalves"),
    lines: t.expose("lines", { type: [PayslipLine] }),
    gross: t.expose("gross", { type: "Paise" }),
    net: t.expose("net", { type: "Paise" }),
    cost: t.expose("cost", { type: "Paise" }),
    employerPf: t.field({
      type: "Paise",
      description: "PF, pension, insurance and charges that the company pays on top.",
      resolve: (slip) => slip.pfEmployer + slip.pension + slip.insurance + slip.pfAdmin,
    }),
    employerEsi: t.expose("esiEmployer", { type: "Paise" }),
    warnings: t.exposeStringList("warnings"),
    profile: t.expose("profile", { type: PayProfile }),
    year: t.expose("year", { type: YearSoFar }),
  }),
})

const PayFileKind = builder.enumType("PayFileKind", { values: payOut.PAY_FILES })
const PayFile = builder
  .objectRef<Awaited<ReturnType<typeof payOut.makePayFile>>>("PayFile")
  .implement({
    fields: (t) => ({
      name: t.exposeString("name"),
      content: t.exposeString("content"),
      people: t.exposeInt("people"),
      missing: t.exposeStringList("missing", {
        description: "People who are not in the file, because their number is missing.",
      }),
    }),
  })
const SalaryPaymentInput = builder.inputType("SalaryPaymentInput", {
  fields: (t) => ({
    payslipIds: t.idList({ required: true }),
    date: t.field({ type: "Day", required: true }),
    accountId: t.id({ required: true }),
  }),
})

// ---------- Operations ----------

const mayRun = allow("payroll.edit")
const runWithProof = allow("payroll.edit", { proof: true })
const mayChange = allow("salary.edit")
const changeWithProof = allow("salary.edit", { proof: true })

builder.queryFields((t) => ({
  paySetup: t.field({
    type: PaySetup,
    extensions: allow(["paySetup.edit", "salary.edit", "payroll.edit"]),
    args: { at: t.arg(at) },
    resolve: (_, _args, context) => setup.getPaySetup(inside(context)),
  }),
  personPay: t.field({
    type: PersonPay,
    extensions: allow("salary.view"),
    args: { at: t.arg(at), employeeId: t.arg.id({ required: true }) },
    resolve: async (_, { employeeId }, context) => {
      const workspace = await openPay(inside(context), "salary.view")
      const person = check(id, employeeId)
      const pay = await salaries.getPay(workspace, person)
      return { ...pay, payslips: await slips.payslipsOf(workspace, person) }
    },
  }),
  payroll: t.field({
    type: Payroll,
    extensions: mayRun,
    args: { at: t.arg(at) },
    resolve: async (_, _args, context) => {
      const workspace = await openPay(inside(context), "payroll.edit")
      return {
        runs: await runs.listRuns(workspace),
        next: await runs.nextMonth(workspace),
        isSetUp: (await setup.findSettings(workspace)) !== null,
      }
    },
  }),
  payRun: t.field({
    type: PayRunType,
    extensions: mayRun,
    args: { at: t.arg(at), id: t.arg.id({ required: true }) },
    resolve: async (_, args, context) => {
      const workspace = await openPay(inside(context), "payroll.edit")
      const runId = check(id, args.id)
      return {
        ...(await runs.getRun(workspace, runId)),
        payments: await payOut.listSalaryPayments(workspace, runId),
      }
    },
  }),
  payslips: t.field({
    type: PayslipPage,
    extensions: mayRun,
    args: {
      at: t.arg(at),
      runId: t.arg.id({ required: true }),
      view: t.arg({ type: PayslipView }),
      first: t.arg.int(),
      after: t.arg.string(),
      search: t.arg.string(),
      sort: t.arg({ type: PayslipSort }),
    },
    resolve: async (_, { runId, ...args }, context) =>
      slips.listPayslips(
        await openPay(inside(context), "payroll.edit"),
        check(id, runId),
        args
      ),
  }),
  payslip: t.field({
    type: PayslipType,
    extensions: allow("salary.view"),
    args: { at: t.arg(at), id: t.arg.id({ required: true }) },
    resolve: async (_, args, context) =>
      slips.getPayslip(await openPay(inside(context), "salary.view"), check(id, args.id)),
  }),
  myPayslips: t.field({
    type: [PayslipOfPerson],
    extensions: allow("member"),
    args: { at: t.arg(at) },
    resolve: async (_, _args, context) => {
      const workspace = inside(context)
      return slips.payslipsOf(workspace, (await requireMe(workspace)).id)
    },
  }),
  myPayslip: t.field({
    type: PayslipType,
    description: "One of the person's own payslips. Others are not found.",
    extensions: allow("member"),
    args: { at: t.arg(at), id: t.arg.id({ required: true }) },
    resolve: (_, args, context) => slips.getPayslip(inside(context), check(id, args.id)),
  }),
}))

builder.mutationFields((t) => ({
  savePaySettings: t.boolean({
    extensions: allow("paySetup.edit", { proof: true }),
    args: { at: t.arg(at), values: t.arg({ type: PaySettingsInput, required: true }) },
    resolve: async (_, { values }, context) => {
      await setup.savePaySettings(inside(context), check(paySettingsSchema, values))
      return true
    },
  }),
  savePayRule: t.boolean({
    description: "Adds rates from a day on, or corrects the ones that begin on that day.",
    extensions: allow("paySetup.edit", { proof: true }),
    args: { at: t.arg(at), rule: t.arg({ type: PayRuleInput, required: true }) },
    resolve: async (_, { rule }, context) => {
      const { place, startsOn } = rule
      await setup.savePayRule(inside(context), {
        place: check(z.string().trim().max(80), place),
        startsOn,
        ...check(payRuleSchema, { kind: rule.kind, values: rule.values }),
      })
      return true
    },
  }),
  savePayComponent: t.id({
    extensions: allow("paySetup.edit"),
    args: {
      at: t.arg(at),
      id: t.arg.id(),
      values: t.arg({ type: PayComponentInput, required: true }),
    },
    resolve: (_, args, context) =>
      setup.saveComponent(
        inside(context),
        check(id.nullable(), args.id ?? null),
        check(componentSchema, args.values)
      ),
  }),
  closePayComponent: t.boolean({
    extensions: allow("paySetup.edit"),
    args: { at: t.arg(at), id: t.arg.id({ required: true }) },
    resolve: async (_, args, context) => {
      await setup.closeComponent(inside(context), check(id, args.id))
      return true
    },
  }),

  setSalary: t.field({
    type: SalaryResult,
    extensions: changeWithProof,
    args: {
      at: t.arg(at),
      employeeId: t.arg.id({ required: true }),
      values: t.arg({ type: SalaryInput, required: true }),
    },
    resolve: async (_, { employeeId, values }, context) =>
      salaries.setSalary(
        await openPay(inside(context), "salary.edit"),
        check(id, employeeId),
        check(salarySchema, values)
      ),
  }),
  removeSalary: t.boolean({
    description: "Takes back a request, or a salary that no payroll has used.",
    extensions: changeWithProof,
    args: { at: t.arg(at), id: t.arg.id({ required: true }) },
    resolve: async (_, args, context) => {
      const workspace = await openPay(inside(context), "salary.edit")
      await salaries.removeSalary(workspace, check(id, args.id))
      return true
    },
  }),
  savePayProfile: t.boolean({
    extensions: changeWithProof,
    args: {
      at: t.arg(at),
      employeeId: t.arg.id({ required: true }),
      values: t.arg({ type: PayProfileInput, required: true }),
    },
    resolve: async (_, { employeeId, values }, context) => {
      await salaries.saveProfile(
        await openPay(inside(context), "salary.edit"),
        check(id, employeeId),
        check(profileSchema, {
          ...values,
          pan: values.pan ?? null,
          accountNumber: values.accountNumber ?? null,
        })
      )
      return true
    },
  }),
  saveTaxDeclaration: t.boolean({
    extensions: mayChange,
    args: {
      at: t.arg(at),
      employeeId: t.arg.id({ required: true }),
      values: t.arg({ type: TaxDeclarationInput, required: true }),
    },
    resolve: async (_, { employeeId, values }, context) => {
      await salaries.saveDeclaration(
        await openPay(inside(context), "salary.edit"),
        check(id, employeeId),
        check(declarationSchema, values)
      )
      return true
    },
  }),
  addPayExtra: t.id({
    extensions: mayChange,
    args: { at: t.arg(at), values: t.arg({ type: PayExtraInput, required: true }) },
    resolve: async (_, { values }, context) =>
      salaries.addExtra(
        await openPay(inside(context), "salary.edit"),
        check(extraSchema, values)
      ),
  }),
  removePayExtra: t.boolean({
    extensions: mayChange,
    args: { at: t.arg(at), id: t.arg.id({ required: true }) },
    resolve: async (_, args, context) => {
      const workspace = await openPay(inside(context), "salary.edit")
      await salaries.removeExtra(workspace, check(id, args.id))
      return true
    },
  }),
  giveStaffLoan: t.id({
    extensions: changeWithProof,
    args: { at: t.arg(at), values: t.arg({ type: StaffLoanInput, required: true }) },
    resolve: async (_, { values }, context) =>
      salaries.giveLoan(
        await openPay(inside(context), "salary.edit"),
        check(loanSchema, values)
      ),
  }),
  receiveStaffLoan: t.boolean({
    description: "The rest of a loan was paid back in one go, not from the pay.",
    extensions: mayChange,
    args: {
      at: t.arg(at),
      id: t.arg.id({ required: true }),
      date: t.arg({ type: "Day", required: true }),
      accountId: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await salaries.receiveLoan(
        await openPay(inside(context), "salary.edit"),
        check(id, args.id),
        { date: args.date, accountId: check(id, args.accountId) }
      )
      return true
    },
  }),

  startPayRun: t.id({
    extensions: mayRun,
    args: { at: t.arg(at), month: t.arg.string({ required: true }) },
    resolve: async (_, { month }, context) =>
      runs.startRun(
        await openPay(inside(context), "payroll.edit"),
        check(monthSchema, month)
      ),
  }),
  recalculatePayRun: t.boolean({
    extensions: mayRun,
    args: { at: t.arg(at), id: t.arg.id({ required: true }) },
    resolve: async (_, args, context) => {
      const workspace = await openPay(inside(context), "payroll.edit")
      await runs.recalculate(workspace, check(id, args.id))
      return true
    },
  }),
  discardPayRun: t.boolean({
    extensions: mayRun,
    args: { at: t.arg(at), id: t.arg.id({ required: true }) },
    resolve: async (_, args, context) => {
      const workspace = await openPay(inside(context), "payroll.edit")
      await runs.discardRun(workspace, check(id, args.id))
      return true
    },
  }),
  submitPayRun: t.field({
    type: PayRunStatus,
    description: "Sends it for approval, or finishes it when no rule asks for one.",
    extensions: runWithProof,
    args: { at: t.arg(at), id: t.arg.id({ required: true }) },
    resolve: async (_, args, context) => {
      const workspace = await openPay(inside(context), "payroll.edit")
      return runs.submitRun(workspace, check(id, args.id))
    },
  }),
  withdrawPayRun: t.boolean({
    extensions: mayRun,
    args: { at: t.arg(at), id: t.arg.id({ required: true }) },
    resolve: async (_, args, context) => {
      const workspace = await openPay(inside(context), "payroll.edit")
      await runs.withdrawRun(workspace, check(id, args.id))
      return true
    },
  }),
  recordSalaryPayment: t.id({
    description: "Notes that salaries have left the bank. The app never moves money.",
    extensions: runWithProof,
    args: {
      at: t.arg(at),
      runId: t.arg.id({ required: true }),
      values: t.arg({ type: SalaryPaymentInput, required: true }),
    },
    resolve: async (_, { runId, values }, context) =>
      payOut.recordSalaryPayment(
        await openPay(inside(context), "payroll.edit"),
        check(id, runId),
        check(paymentSchema, values)
      ),
  }),
  makePayFile: t.field({
    type: PayFile,
    description:
      "For the bank, PF or ESI. A mutation, because each time is in the history.",
    extensions: runWithProof,
    args: {
      at: t.arg(at),
      runId: t.arg.id({ required: true }),
      kind: t.arg({ type: PayFileKind, required: true }),
    },
    resolve: async (_, { runId, kind }, context) =>
      payOut.makePayFile(
        await openPay(inside(context), "payroll.edit"),
        check(id, runId),
        kind
      ),
  }),
}))

// ---------- Gratuity, bonus and leave pay ----------

const Settlement = builder
  .objectRef<Awaited<ReturnType<typeof settlement.getSettlement>>>("LeaverSettlement")
  .implement({
    fields: (t) => ({
      wages: t.expose("wages", { type: "Paise" }),
      joinedOn: t.expose("joinedOn", { type: "Day" }),
      years: t.exposeInt("years"),
      months: t.exposeInt("months"),
      eligible: t.exposeBoolean("eligible"),
      gratuity: t.expose("gratuity", { type: "Paise" }),
      leaveDays: t.exposeFloat("leaveDays"),
      leavePay: t.expose("leavePay", { type: "Paise" }),
    }),
  })

const BonusLine = builder
  .objectRef<Awaited<ReturnType<typeof settlement.listBonus>>[number]>("BonusLine")
  .implement({
    fields: (t) => ({
      employeeId: t.exposeID("employeeId"),
      name: t.exposeString("name"),
      months: t.exposeInt("months"),
      wages: t.expose("wages", { type: "Paise" }),
      amount: t.expose("amount", { type: "Paise" }),
      added: t.exposeBoolean("added"),
    }),
  })

const bonusSchema = z.object({
  year: z.number().int().min(2015).max(2100),
  rate: z.number().int().min(833, "8.33% at least.").max(2000, "20% at most."),
  limit: z.number().int().min(7_000_00, "₹7,000 at least.").max(21_000_00),
})

builder.queryFields((t) => ({
  settlement: t.field({
    type: Settlement,
    description: "Gratuity and leave pay of somebody who leaves.",
    extensions: allow("salary.view"),
    args: {
      at: t.arg(at),
      employeeId: t.arg.id({ required: true }),
      lastDay: t.arg({ type: "Day", required: true }),
      needsYears: t.arg.int({ required: true }),
    },
    resolve: async (_, args, context) =>
      settlement.getSettlement(
        await openPay(inside(context), "salary.view"),
        check(z.uuid(), args.employeeId),
        args.lastDay,
        check(z.number().int().min(0).max(5), args.needsYears)
      ),
  }),
  statutoryBonus: t.field({
    type: [BonusLine],
    extensions: allow("salary.view"),
    args: {
      at: t.arg(at),
      year: t.arg.int({ required: true }),
      rate: t.arg.int({ required: true }),
      limit: t.arg({ type: "Paise", required: true }),
    },
    resolve: async (_, { year, rate, limit }, context) =>
      settlement.listBonus(
        await openPay(inside(context), "salary.view"),
        check(bonusSchema, { year, rate, limit })
      ),
  }),
}))

builder.mutationFields((t) => ({
  addStatutoryBonus: t.int({
    description: "Returns for how many people it was added.",
    extensions: mayChange,
    args: {
      at: t.arg(at),
      year: t.arg.int({ required: true }),
      rate: t.arg.int({ required: true }),
      limit: t.arg({ type: "Paise", required: true }),
      month: t.arg.string({ required: true }),
    },
    resolve: async (_, args, context) =>
      settlement.addBonus(
        await openPay(inside(context), "salary.edit"),
        check(bonusSchema, { year: args.year, rate: args.rate, limit: args.limit }),
        check(z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), args.month)
      ),
  }),
}))

builder.mutationFields((t) => ({
  tdsFile: t.string({
    description: "Pay and tax of one quarter, with each PAN, for the TDS statement.",
    extensions: runWithProof,
    args: {
      at: t.arg(at),
      year: t.arg.int({ required: true }),
      quarter: t.arg.int({ required: true }),
    },
    resolve: async (_, args, context) =>
      tds.tdsFile(
        await openPay(inside(context), "payroll.edit"),
        check(z.number().int().min(2015).max(2100), args.year),
        check(z.number().int().min(1).max(4), args.quarter)
      ),
  }),
}))
