"use client"

import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import { LoadError } from "@/components/common/load-error"
import { TextField } from "@/components/common/text-field"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  ApprovalNotice,
  useApprovalWhileTyping,
} from "@/features/approvals/record-approval"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  PaySetupDocument,
  SetSalaryDocument,
  type PaySetupQuery,
  type PersonPayQuery,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useApi } from "@/lib/use-api"
import { useRefresh } from "@/lib/use-change"
import { startOfMonth, todayInIndia } from "@/shared/dates"
import { formatMoney, parseRupees, sum, toRupeesText } from "@/shared/money"
import {
  salaryFormSchema,
  type SalaryInput,
  type SalaryValues,
} from "@/shared/payroll/payroll.schema"
import { PayDialog } from "./pay-dialog"

type Component = PaySetupQuery["paySetup"]["components"][number]
type Salary = PersonPayQuery["personPay"]["salaries"][number]
type Props = {
  employee: { id: string; name: string; joinedOn: string; branchId: string }
  /** The latest salary, to begin with. */
  last: Salary | undefined
  onClose: () => void
}

export function SalaryDialog(props: Props) {
  const { at } = useWorkspace().settings
  const setup = useApi(PaySetupDocument, { at })
  if (setup.isError)
    return <LoadError error={setup.error} onRetry={() => setup.refetch()} />
  // The form begins with the parts of the salary, so it waits for them.
  return setup.data ? (
    <SalaryForm {...props} components={setup.data.paySetup.components} />
  ) : null
}

function SalaryForm({
  employee,
  last,
  components,
  onClose,
}: Props & { components: Component[] }) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const [monthly, setMonthly] = useState("")
  const thisMonth = startOfMonth(todayInIndia())
  const form = useForm<SalaryInput, unknown, SalaryValues>({
    resolver: zodResolver(salaryFormSchema),
    defaultValues: {
      startsOn: last || employee.joinedOn > thisMonth ? thisMonth : employee.joinedOn,
      reason: last ? "" : "Agreed when joining",
      lines: components.map((component) => ({
        componentId: component.id,
        amount: toRupeesText(
          last?.lines.find((line) => line.componentId === component.id)?.amount ?? 0
        ),
      })),
    },
  })
  const { errors, isSubmitting } = form.formState
  const lines = useWatch({ control: form.control, name: "lines" })
  const total = sum(lines.map((line) => parseRupees(line.amount) ?? 0))
  const levels = useApprovalWhileTyping({
    kind: "salary",
    branchId: employee.branchId,
    amount: total,
  })

  const submit = form.handleSubmit(async (values) => {
    try {
      const { setSalary: saved } = await callApi(SetSalaryDocument, {
        at,
        employeeId: employee.id,
        values,
      })
      toast.success(saved.status === "approval" ? "Sent to be approved" : "Salary saved")
      onClose()
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })

  function split() {
    const amounts = splitSalary(parseRupees(monthly) ?? 0, components)
    amounts.forEach((amount, index) =>
      form.setValue(`lines.${index}.amount`, toRupeesText(amount), {
        shouldValidate: form.formState.isSubmitted,
      })
    )
  }

  const lineError = errors.lines as { message?: string; root?: { message?: string } }
  return (
    <PayDialog
      wide
      title={`Salary of ${employee.name}`}
      description="What a full month brings, before deductions. Days without pay are taken off by themselves."
      submitLabel={levels.length > 0 ? "Send for approval" : "Save salary"}
      pending={isSubmitting}
      onSubmit={submit}
      onClose={onClose}
    >
      <ApprovalNotice levels={levels} />
      <Field>
        <FieldLabel htmlFor="monthly">Together in a month</FieldLabel>
        <div className="flex gap-2">
          <Input
            id="monthly"
            inputMode="decimal"
            placeholder="30000"
            value={monthly}
            onChange={(event) => setMonthly(event.target.value)}
          />
          <Button
            type="button"
            variant="outline"
            disabled={!parseRupees(monthly)}
            onClick={split}
          >
            Split it
          </Button>
        </div>
        <FieldDescription>
          Half goes to the first part and a fifth to the rent allowance. Change it below
          as agreed.
        </FieldDescription>
      </Field>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        {components.map((component, index) => (
          <TextField
            key={component.id}
            label={component.name}
            inputMode="decimal"
            registration={form.register(`lines.${index}.amount`)}
            error={errors.lines?.[index]?.amount}
          />
        ))}
      </div>
      <p className="flex justify-between border-y py-3 text-sm font-medium">
        Together <span className="tabular-nums">{formatMoney(total)}</span>
      </p>
      <FieldError
        errors={[lineError?.root ?? (lineError?.message ? lineError : undefined)]}
      />
      <TextField
        label="From"
        type="date"
        registration={form.register("startsOn")}
        error={errors.startsOn}
      />
      <TextField
        label="Reason"
        placeholder="Yearly raise"
        registration={form.register("reason")}
        error={errors.reason}
      />
      <FieldError errors={[errors.root]} />
    </PayDialog>
  )
}

/** A usual split to begin with, in whole rupees. The last wage part takes what is left. */
function splitSalary(total: number, components: Component[]): number[] {
  const toRupee = (amount: number) => Math.round(amount / 100) * 100
  const amounts = components.map(() => 0)
  if (components.length === 0) return amounts
  const rent = components.findIndex((component) => !component.isWage)
  const rest = components.findLastIndex((component) => component.isWage)
  amounts[0] = toRupee(total * 0.5)
  if (rent > 0) amounts[rent] = toRupee(total * 0.2)
  amounts[Math.max(rest, 0)] += total - sum(amounts)
  return amounts
}
