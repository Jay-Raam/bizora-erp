import { useState } from "react"
import { SubmitButton } from "@/components/common/submit-button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { MoneyAccountField } from "@/features/payroll/money-account-field"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { PayTdsDocument, type TdsYearQuery } from "@/graphql/generated/graphql"
import { useChange } from "@/lib/use-change"
import { formatMonth, todayInIndia } from "@/shared/dates"
import { formatMoney, parseRupees, toRupeesText } from "@/shared/money"
import { tdsPaymentSchema } from "@/shared/trade/tds.schema"

/** Notes what was paid on the portal. Nothing is paid from here. */
export function PayTdsDialog({
  month,
  onClose,
}: {
  month: TdsYearQuery["tdsYear"]["months"][number]
  onClose: () => void
}) {
  const { settings, branch, openBranches } = useWorkspace()
  const pay = useChange(PayTdsDocument, "Payment noted")
  const [amount, setAmount] = useState(() => toRupeesText(month.left))
  const [date, setDate] = useState(todayInIndia)
  const [accountId, setAccountId] = useState("")
  const [bsrCode, setBsrCode] = useState("")
  const [challan, setChallan] = useState("")
  const [problem, setProblem] = useState<{ field: string; message: string } | null>(null)
  const save = () => {
    const checked = tdsPaymentSchema.safeParse({
      month: month.month,
      amount: parseRupees(amount) ?? Number.NaN,
      date,
      branchId: (branch ?? openBranches[0])?.id,
      accountId,
      bsrCode,
      challan,
    })
    if (!checked.success) {
      const [{ path, message }] = checked.error.issues
      return setProblem({ field: String(path[0]), message })
    }
    setProblem(null)
    pay.mutate({ at: settings.at, values: checked.data }, { onSuccess: onClose })
  }
  const box = (
    field: string,
    label: string,
    value: string,
    onChange: (value: string) => void,
    input: React.ComponentProps<typeof Input> = {}
  ) => (
    <Field data-invalid={problem?.field === field}>
      <FieldLabel htmlFor={`tds-${field}`}>{label}</FieldLabel>
      <Input
        id={`tds-${field}`}
        value={value}
        aria-invalid={problem?.field === field}
        onChange={(event) => {
          onChange(event.target.value)
          setProblem(null)
        }}
        {...input}
      />
      {problem?.field === field && <FieldError>{problem.message}</FieldError>}
    </Field>
  )
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>TDS of {formatMonth(month.month)}</DialogTitle>
          <DialogDescription>
            {formatMoney(month.left)} is open. Pay it on the income tax portal first. This
            only notes it in your books.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          {box("amount", "Amount (₹)", amount, setAmount, { inputMode: "decimal" })}
          {box("date", "Paid on", date, setDate, { type: "date" })}
          <div className="sm:col-span-2">
            <MoneyAccountField
              label="Paid from"
              value={accountId}
              onChange={setAccountId}
            />
          </div>
          {box("bsrCode", "BSR code", bsrCode, setBsrCode, {
            inputMode: "numeric",
            placeholder: "7 digits, on the challan",
          })}
          {box("challan", "Challan number", challan, setChallan, {
            inputMode: "numeric",
            placeholder: "Up to 5 digits",
          })}
        </div>
        <DialogFooter>
          <SubmitButton
            type="button"
            size="default"
            pending={pay.isPending}
            onClick={save}
          >
            Note the payment
          </SubmitButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
