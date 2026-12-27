"use client"

import Link from "next/link"
import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { SelectField } from "@/components/common/select-field"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { FieldError } from "@/components/ui/field"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AccountsDocument,
  WriteBankEntryDocument,
  type OpenBankLinesQuery,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { onlyByButton } from "@/lib/only-by-button"
import { useApi } from "@/lib/use-api"
import { useRefresh } from "@/lib/use-change"
import { bankEntrySchema, type BankEntryValues } from "@/shared/bank/bank.schema"
import { formatDate, todayInIndia } from "@/shared/dates"
import { formatMoney } from "@/shared/money"

type Line = OpenBankLinesQuery["openBankLines"]["rows"][number]

/** For what only the bank knew about, such as interest or a charge. */
export function WriteEntryDialog({
  bankAccountId,
  line,
  onDone,
  onClose,
}: {
  bankAccountId: string
  line: Line
  onDone: () => void
  onClose: () => void
}) {
  const { settings, basePath, branch, openBranches } = useWorkspace()
  const { at } = settings
  const refresh = useRefresh()
  const accounts = useApi(AccountsDocument, { at, on: todayInIndia() })
  const branches = openBranches.filter((entry) => settings.can("journal.add", entry.slug))
  const cameIn = line.amount > 0
  const usual = cameIn ? "income" : "expense"
  const form = useForm<BankEntryValues>({
    resolver: zodResolver(bankEntrySchema),
    defaultValues: {
      branchId: branch?.id ?? (branches.length === 1 ? branches[0].id : ""),
      accountId: "",
      date: line.date,
      memo: line.description,
    },
  })
  const { errors, isSubmitting } = form.formState

  const save = form.handleSubmit(async (values) => {
    try {
      const { writeBankEntry: needsApproval } = await callApi(WriteBankEntryDocument, {
        at,
        accountId: bankAccountId,
        lineId: line.id,
        values,
      })
      toast.success(
        needsApproval
          ? "Sent for approval. The line can be matched after that."
          : "Written into the books and matched"
      )
      onDone()
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Write into the books</DialogTitle>
          <DialogDescription>
            {formatMoney(Math.abs(line.amount))} {cameIn ? "came in" : "went out"} on{" "}
            {formatDate(line.date)}. For money{" "}
            {cameIn ? "from a customer" : "to a vendor"},{" "}
            <Link
              href={`${basePath}${cameIn ? "/sales/receipts/new" : "/purchases/payments/new"}`}
              className="underline underline-offset-4"
            >
              {cameIn ? "record a receipt" : "record a payment"}
            </Link>{" "}
            instead.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onKeyDown={onlyByButton}
          onSubmit={save}
          className="flex flex-col gap-5"
        >
          <TextField
            label="What for"
            registration={form.register("memo")}
            error={errors.memo}
          />
          <SelectField
            control={form.control}
            name="accountId"
            label={cameIn ? "Where it came from" : "What it was spent on"}
            placeholder="Choose an account"
            hint={
              cameIn
                ? "Such as interest earned."
                : "Such as bank charges. To claim the GST on them, enter a bill from the bank instead."
            }
            options={(accounts.data?.accounts ?? [])
              .filter((account) => !account.closed && account.id !== bankAccountId)
              // Costs first for money that went out, and income first for money that came in.
              .toSorted(
                (one, other) => Number(other.type === usual) - Number(one.type === usual)
              )
              .map((account) => ({ value: account.id, label: account.name }))}
          />
          <div className="grid grid-cols-2 gap-4">
            <SelectField
              control={form.control}
              name="branchId"
              label="Branch"
              options={branches.map((entry) => ({ value: entry.id, label: entry.name }))}
            />
            <TextField
              label="Date"
              type="date"
              registration={form.register("date")}
              error={errors.date}
            />
          </div>
          <FieldError errors={[errors.root]} />
          <DialogFooter>
            <SubmitButton size="default" pending={isSubmitting}>
              Write and match
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
