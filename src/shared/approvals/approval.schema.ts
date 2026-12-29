import { z } from "zod"

/** What a rule can cover. Each kind says which facts its conditions can use. */
export const APPROVAL_KINDS = {
  journal: {
    label: "Journal",
    facts: ["amount", "branch", "requesterRole", "department"],
  },
  invoice: {
    label: "Invoice",
    facts: ["amount", "branch", "requesterRole", "department"],
  },
  creditNote: {
    label: "Credit note",
    facts: ["amount", "branch", "requesterRole", "department"],
  },
  purchaseOrder: {
    label: "Purchase order",
    facts: ["amount", "branch", "requesterRole", "department"],
  },
  bill: { label: "Bill", facts: ["amount", "branch", "requesterRole", "department"] },
  debitNote: {
    label: "Debit note",
    facts: ["amount", "branch", "requesterRole", "department"],
  },
  payment: {
    label: "Payment to a vendor",
    facts: ["amount", "branch", "requesterRole", "department"],
  },
  adjustment: {
    label: "Stock correction",
    facts: ["amount", "branch", "requesterRole", "department"],
  },
  expense: {
    label: "Expense",
    facts: ["amount", "branch", "requesterRole", "department"],
  },
  leave: { label: "Leave", facts: ["branch", "requesterRole", "department"] },
  attendance: {
    label: "Attendance correction",
    facts: ["branch", "requesterRole", "department"],
  },
  salary: { label: "Salary", facts: ["amount", "branch", "requesterRole", "department"] },
  payroll: { label: "Payroll", facts: ["amount", "requesterRole", "department"] },
  reopening: { label: "Opening closed books", facts: ["requesterRole", "department"] },
} as const satisfies Record<string, { label: string; facts: readonly Fact[] }>

export type Fact = "amount" | "branch" | "requesterRole" | "department"
export type ApprovalKind = keyof typeof APPROVAL_KINDS
export const isApprovalKind = (kind: string): kind is ApprovalKind =>
  Object.hasOwn(APPROVAL_KINDS, kind)
export const ALL_APPROVAL_KINDS = Object.keys(APPROVAL_KINDS) as ApprovalKind[]

/** One line of "when" in a rule. Every line must be true for the rule to fit. */
const conditionSchema = z.discriminatedUnion("fact", [
  z.object({
    fact: z.literal("amount"),
    is: z.enum(["above", "upTo"]),
    // Without an amount the rule would be about everything, which is never what was meant.
    paise: z
      .number()
      .int()
      .min(1, "Enter the amount of this condition.")
      .max(Number.MAX_SAFE_INTEGER),
  }),
  z.object({ fact: z.literal("branch"), branchId: z.uuid("Choose a branch.") }),
  z.object({ fact: z.literal("requesterRole"), roleId: z.uuid("Choose a role.") }),
  /** The department of who asks, from their employee record. */
  z.object({
    fact: z.literal("department"),
    departmentId: z.uuid("Choose a department."),
  }),
])
export type ApprovalCondition = z.infer<typeof conditionSchema>

/** Who may decide a step. `right` means anyone who may approve requests in that branch. */
const approverSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("right") }),
  z.object({ type: z.literal("owner") }),
  /** Whom the person who asks reports to, from their employee record. */
  z.object({ type: z.literal("manager") }),
  z.object({ type: z.literal("role"), roleId: z.uuid("Choose a role.") }),
  z.object({ type: z.literal("person"), userId: z.uuid("Choose a person.") }),
])
export type Approver = z.infer<typeof approverSchema>

const stepSchema = z.object({
  approvers: z.array(approverSchema).min(1, "Choose who approves.").max(10),
  /** One of them is enough, or every one of them has to agree. */
  needs: z.enum(["one", "all"]),
  /** What the approver should look at. */
  note: z.string().trim().max(300, "Use 300 characters at most.").optional(),
  timeLimit: z
    .object({
      minutes: z
        .number("Enter the time.")
        .int("Use whole minutes.")
        .min(3, "At least 3 minutes.")
        .max(30 * 24 * 60, "30 days at most."),
      /** Time running out never approves anything. */
      then: z.discriminatedUnion("action", [
        z.object({ action: z.literal("expire") }),
        /** Closed until somebody unlocks it, which starts again from the first level. */
        z.object({ action: z.literal("lock") }),
        z.object({ action: z.literal("escalate"), to: approverSchema }),
      ]),
    })
    .nullable(),
})
export type ApprovalStep = z.infer<typeof stepSchema>

export const approvalRuleSchema = z
  .object({
    kind: z.enum(ALL_APPROVAL_KINDS),
    name: z
      .string()
      .trim()
      .min(3, "Give the rule a name.")
      .max(80, "Use 80 characters at most."),
    active: z.boolean(),
    conditions: z.array(conditionSchema).max(10),
    steps: z
      .array(stepSchema)
      .min(1, "Add at least one step.")
      .max(5, "5 steps at most."),
  })
  .superRefine(({ kind, conditions }, context) => {
    const allowed: readonly Fact[] = APPROVAL_KINDS[kind].facts
    conditions.forEach(({ fact }, index) => {
      if (allowed.includes(fact)) return
      context.addIssue({
        code: "custom",
        path: ["conditions", index],
        message: "This does not apply to this kind of request.",
      })
    })
  })
export type ApprovalRuleValues = z.infer<typeof approvalRuleSchema>

export const standInSchema = z
  .object({
    standInId: z.uuid("Choose a person."),
    startsOn: z.iso.date("Choose a date."),
    endsOn: z.iso.date("Choose a date."),
  })
  .refine((values) => values.startsOn <= values.endsOn, {
    path: ["endsOn"],
    message: "The last day must not be before the first.",
  })
export type StandInValues = z.infer<typeof standInSchema>
