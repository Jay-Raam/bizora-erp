"use client"

import Link from "next/link"
import { zodResolver } from "@hookform/resolvers/zod"
import { PlusIcon } from "lucide-react"
import {
  Controller,
  FormProvider,
  useFieldArray,
  useForm,
  useWatch,
} from "react-hook-form"
import { toast } from "sonner"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AccountsDocument,
  JournalDocument,
  SaveJournalDocument,
  SubmitJournalDocument,
  type JournalQuery,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useApi } from "@/lib/use-api"
import { onlyByButton } from "@/lib/only-by-button"
import { useRefresh } from "@/lib/use-change"
import { useGoTo } from "@/lib/use-go-to"
import {
  journalFormSchema,
  journalTotals,
  type JournalFormInput,
  type JournalValues,
} from "@/shared/accounting/journal.schema"
import { todayInIndia } from "@/shared/dates"
import { formatMoney, parseRupees, toRupeesText } from "@/shared/money"
import { JournalLineFields } from "./journal-line-fields"

type Journal = JournalQuery["journal"]

const EMPTY_LINE = { accountId: "", debit: "", credit: "", note: "" }

/** Loads the draft when there is one, then shows the form. */
export function JournalEditor({ journalId }: { journalId?: string }) {
  const { settings, can } = useWorkspace()
  const allowed = can(journalId ? "journal.edit" : "journal.add")
  const journal = useApi(
    JournalDocument,
    { at: settings.at, id: journalId ?? "" },
    { enabled: allowed && journalId !== undefined }
  )
  if (!allowed) return <NoAccess what="journals for writing" />
  if (!journalId) return <JournalForm journal={null} />
  if (journal.isPending) return <Skeleton className="h-96" />
  if (journal.isError)
    return <LoadError error={journal.error} onRetry={() => journal.refetch()} />
  return <JournalForm journal={journal.data.journal} />
}

function JournalForm({ journal }: { journal: Journal | null }) {
  const { settings, basePath, branch, openBranches } = useWorkspace()
  const { at } = settings
  const { goTo, isLeaving } = useGoTo()
  const refresh = useRefresh()
  const accounts = useApi(AccountsDocument, { at, on: todayInIndia() })
  const branches = openBranches.filter((entry) =>
    settings.can(journal ? "journal.edit" : "journal.add", entry.slug)
  )
  // A reversal has to cancel the first entry exactly, so only its date and memo can change.
  const linesLocked = journal?.reverses != null

  const form = useForm<JournalFormInput, unknown, JournalValues>({
    resolver: zodResolver(journalFormSchema),
    defaultValues: {
      branchId:
        journal?.branchId ?? branch?.id ?? (branches.length === 1 ? branches[0].id : ""),
      date: journal?.date ?? todayInIndia(),
      memo: journal?.memo ?? "",
      lines: journal?.lines.map(({ accountId, debit, credit, note }) => ({
        accountId,
        debit: toRupeesText(debit),
        credit: toRupeesText(credit),
        note,
      })) ?? [EMPTY_LINE, EMPTY_LINE],
    },
  })
  const lines = useFieldArray({ control: form.control, name: "lines" })
  const { errors, isSubmitting } = form.formState

  function save(andSend: boolean) {
    return form.handleSubmit(async (values) => {
      try {
        const { saveJournal: id } = await callApi(SaveJournalDocument, {
          at,
          id: journal?.id ?? null,
          values,
        })
        // Shown by its own address from now on, so a problem with sending cannot save it twice.
        const page = `${basePath}/accounting/journals/${id}`
        if (andSend) {
          try {
            const { submitJournal: status } = await callApi(SubmitJournalDocument, {
              at,
              id,
            })
            toast.success(
              status === "posted" ? "Journal posted" : "Journal sent for approval"
            )
          } catch (error) {
            toast.error(
              `Saved as a draft. ${error instanceof Error ? error.message : ""}`
            )
          }
        } else {
          toast.success("Draft saved")
        }
        goTo(page)
        await refresh()
      } catch (error) {
        showFormError(form, error)
      }
    })
  }

  return (
    <FormProvider {...form}>
      <form
        onKeyDown={onlyByButton}
        noValidate
        onSubmit={save(true)}
        className="flex max-w-5xl flex-col gap-6"
      >
        <PageHeader title={journal ? "Edit journal" : "New journal"}>
          <Button type="button" variant="ghost" asChild>
            <Link
              href={
                journal
                  ? `${basePath}/accounting/journals/${journal.id}`
                  : `${basePath}/accounting/journals`
              }
            >
              Cancel
            </Link>
          </Button>
        </PageHeader>
        <div className="grid gap-5 sm:grid-cols-[1fr_12rem]">
          <Controller
            control={form.control}
            name="branchId"
            render={({ field }) => (
              <Field data-invalid={!!errors.branchId}>
                <FieldLabel htmlFor="branch">Branch</FieldLabel>
                <Select
                  value={field.value}
                  onValueChange={field.onChange}
                  disabled={linesLocked}
                >
                  <SelectTrigger
                    id="branch"
                    className="w-full"
                    aria-invalid={!!errors.branchId}
                  >
                    <SelectValue placeholder="Choose a branch" />
                  </SelectTrigger>
                  <SelectContent>
                    {branches.map((entry) => (
                      <SelectItem key={entry.id} value={entry.id}>
                        {entry.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError errors={[errors.branchId]} />
              </Field>
            )}
          />
          <TextField
            label="Date"
            type="date"
            registration={form.register("date")}
            error={errors.date}
          />
          <TextField
            className="sm:col-span-2"
            label="What is it for"
            placeholder="Shop rent for December"
            registration={form.register("memo")}
            error={errors.memo}
          />
        </div>

        <section>
          <h2 className="mb-1 text-lg font-semibold tracking-tight">Lines</h2>
          {linesLocked && (
            <p className="mb-2 text-sm text-muted-foreground">
              This cancels {journal?.reverses?.number}, so its lines stay as they are.
            </p>
          )}
          <div className="flex flex-col divide-y border-y">
            {lines.fields.map((line, index) => (
              <JournalLineFields
                key={line.id}
                index={index}
                locked={linesLocked}
                accounts={accounts.data?.accounts ?? []}
                onRemove={lines.fields.length > 2 ? () => lines.remove(index) : undefined}
              />
            ))}
          </div>
          <FieldError
            className="mt-2"
            errors={[errors.lines?.root, errors.lines as { message?: string }]}
          />
          {!linesLocked && (
            <Button
              type="button"
              variant="outline"
              className="mt-3"
              onClick={() => lines.append(EMPTY_LINE)}
            >
              <PlusIcon /> Add line
            </Button>
          )}
        </section>

        <JournalFooter />
        <FieldError errors={[errors.root]} />
        <div className="flex flex-wrap gap-2">
          <SubmitButton pending={isSubmitting || isLeaving}>Send journal</SubmitButton>
          <Button
            type="button"
            variant="outline"
            size="lg"
            disabled={isSubmitting || isLeaving}
            onClick={save(false)}
          >
            Save draft
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          If an approval rule covers it, it waits for approval. Otherwise it goes into the
          books at once.
        </p>
      </form>
    </FormProvider>
  )
}

/** Kept apart so that typing an amount redraws only the totals. */
function JournalFooter() {
  const lines = useWatch<JournalFormInput, "lines">({ name: "lines" })
  const { debit, credit, difference } = journalTotals(
    lines.map((line) => ({
      debit: parseRupees(line.debit) ?? 0,
      credit: parseRupees(line.credit) ?? 0,
    }))
  )
  return (
    <dl
      className="grid grid-cols-2 gap-4 rounded-xl bg-muted p-5 sm:grid-cols-3"
      aria-live="polite"
    >
      <div>
        <dt className="text-sm text-muted-foreground">Debits</dt>
        <dd className="mt-0.5 text-lg font-semibold">{formatMoney(debit)}</dd>
      </div>
      <div>
        <dt className="text-sm text-muted-foreground">Credits</dt>
        <dd className="mt-0.5 text-lg font-semibold">{formatMoney(credit)}</dd>
      </div>
      <div>
        <dt className="text-sm text-muted-foreground">
          {difference === 0 ? "Balance" : "Still missing"}
        </dt>
        <dd
          className={
            difference === 0
              ? "mt-0.5 text-lg font-semibold"
              : "mt-0.5 text-lg font-semibold text-due"
          }
        >
          {difference === 0
            ? debit === 0
              ? "Nothing yet"
              : "Equal"
            : `${formatMoney(Math.abs(difference))} ${difference > 0 ? "credit" : "debit"}`}
        </dd>
      </div>
    </dl>
  )
}
