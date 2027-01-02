"use client"

import { useEffect } from "react"
import Link from "next/link"
import { zodResolver } from "@hookform/resolvers/zod"
import {
  Controller,
  FormProvider,
  useForm,
  useFormContext,
  useFormState,
  useWatch,
} from "react-hook-form"
import { toast } from "sonner"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { SelectField } from "@/components/common/select-field"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Skeleton } from "@/components/ui/skeleton"
import { ContactSelect } from "@/features/contacts/contact-select"
import { PAYMENTS } from "@/features/trade/kinds"
import {
  ApprovalNotice,
  useApprovalWhileTyping,
} from "@/features/approvals/record-approval"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AccountChoicesDocument,
  ContactDocument,
  OpenDocumentsDocument,
  RecordPaymentDocument,
  type OpenDocumentsQuery,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useApi } from "@/lib/use-api"
import { onlyByButton } from "@/lib/only-by-button"
import { useRefresh } from "@/lib/use-change"
import { useGoTo } from "@/lib/use-go-to"
import { formatDate, todayInIndia } from "@/shared/dates"
import { formatMoney, parseRupees, sum, toRupeesText } from "@/shared/money"
import { DOCUMENT_KINDS, PARTY, type Side } from "@/shared/trade/document-kinds"
import {
  paymentFormSchema,
  type PaymentFormInput,
  type PaymentValues,
  type PickedRecord,
} from "@/shared/trade/document.schema"

type OpenDocument = OpenDocumentsQuery["openDocuments"][number]

export function PaymentEditor({
  side,
  contactId,
  documentId,
}: {
  side: Side
  contactId?: string
  /** The invoice or bill to pay in full. */
  documentId?: string
}) {
  const { settings } = useWorkspace()
  const { at, can } = settings
  const allowed = can(`${PAYMENTS[side].page}.add`)
  const contact = useApi(
    ContactDocument,
    { at, id: contactId ?? "" },
    { enabled: allowed && contactId !== undefined }
  )
  const accounts = useApi(
    AccountChoicesDocument,
    { at, purpose: "money" },
    { enabled: allowed }
  )
  if (!allowed)
    return <NoAccess what={`${PAYMENTS[side].plural.toLowerCase()} for writing`} />
  if (contact.isError)
    return <LoadError error={contact.error} onRetry={() => contact.refetch()} />
  if (accounts.isError)
    return <LoadError error={accounts.error} onRetry={() => accounts.refetch()} />
  if (accounts.isPending || (contactId && contact.isPending))
    return <Skeleton className="h-96" />
  return (
    <PaymentForm
      side={side}
      contact={contact.data?.contact ?? null}
      documentId={documentId}
      accounts={accounts.data.accountChoices}
    />
  )
}

function PaymentForm({
  side,
  contact,
  documentId,
  accounts,
}: {
  side: Side
  contact: PickedRecord | null
  documentId?: string
  accounts: { id: string; name: string }[]
}) {
  const { settings, basePath, branch, openBranches } = useWorkspace()
  const { at } = settings
  const { kind, path } = PAYMENTS[side]
  const isSale = side === "sales"
  const { goTo, isLeaving } = useGoTo()
  const refresh = useRefresh()
  const branches = openBranches.filter((entry) =>
    settings.can(`${PAYMENTS[side].page}.add`, entry.slug)
  )
  const bank = accounts.find((account) => account.name === "Bank") ?? accounts[0]
  const form = useForm<PaymentFormInput, unknown, PaymentValues>({
    resolver: zodResolver(paymentFormSchema),
    defaultValues: {
      branchId: branch?.id ?? (branches.length === 1 ? branches[0].id : ""),
      contact: contact && { id: contact.id, name: contact.name },
      date: todayInIndia(),
      amount: "",
      accountId: bank?.id ?? "",
      reference: "",
      settles: [],
    },
  })
  const { errors, isSubmitting } = form.formState
  const [branchId, typed] = useWatch({
    control: form.control,
    name: ["branchId", "amount"],
  })
  const levels = useApprovalWhileTyping(
    { kind: "payment", branchId, amount: parseRupees(typed) },
    !isSale
  )

  const submit = form.handleSubmit(async (values) => {
    try {
      const { recordPayment: payment } = await callApi(RecordPaymentDocument, {
        at,
        kind,
        values,
      })
      toast.success(
        payment.status === "approval" ? "Payment sent for approval" : "Payment recorded"
      )
      goTo(`${basePath}${path}?open=${payment.id}`)
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })

  return (
    <FormProvider {...form}>
      <form
        onKeyDown={onlyByButton}
        noValidate
        onSubmit={submit}
        className="flex max-w-4xl flex-col gap-6"
      >
        <PageHeader title={isSale ? "Record money received" : "Record a payment"}>
          <Button type="button" variant="ghost" asChild>
            <Link href={`${basePath}${path}`}>Cancel</Link>
          </Button>
        </PageHeader>
        <div className="grid gap-5 sm:grid-cols-2">
          <Controller
            control={form.control}
            name="contact"
            render={({ field }) => (
              <Field data-invalid={!!errors.contact} className="sm:col-span-2">
                <FieldLabel htmlFor="contact">{PARTY[side].one}</FieldLabel>
                <ContactSelect
                  id="contact"
                  side={side}
                  branchSlug={
                    openBranches.find((entry) => entry.id === branchId)?.slug ?? null
                  }
                  value={field.value}
                  onChange={(picked) => {
                    field.onChange(picked)
                    // These belonged to the contact chosen before.
                    form.setValue("settles", [])
                  }}
                  invalid={!!errors.contact}
                />
                <FieldError errors={[errors.contact]} />
              </Field>
            )}
          />
          <TextField
            label={isSale ? "Amount received (₹)" : "Amount paid (₹)"}
            inputMode="decimal"
            autoComplete="off"
            registration={form.register("amount")}
            error={errors.amount}
          />
          <TextField
            label="Date"
            type="date"
            registration={form.register("date")}
            error={errors.date}
          />
          <SelectField
            control={form.control}
            name="accountId"
            label={isSale ? "Received in" : "Paid from"}
            options={accounts.map((account) => ({
              value: account.id,
              label: account.name,
            }))}
          />
          <TextField
            label="Reference"
            placeholder="UPI or cheque number"
            registration={form.register("reference")}
            error={errors.reference}
          />
          {(!branch || branches.length !== 1) && (
            <SelectField
              control={form.control}
              name="branchId"
              label="Branch"
              placeholder="Choose a branch"
              className="sm:col-span-2"
              options={branches.map((entry) => ({ value: entry.id, label: entry.name }))}
            />
          )}
        </div>
        <WhatItPays side={side} documentId={documentId} />
        <ApprovalNotice levels={levels} />
        <FieldError errors={[errors.root]} />
        <SubmitButton pending={isSubmitting || isLeaving} className="self-start">
          {isSale
            ? "Record money received"
            : levels.length > 0
              ? "Send for approval"
              : "Record payment"}
        </SubmitButton>
      </form>
    </FormProvider>
  )
}

/** The open invoices or bills of the chosen contact. A new contact starts a new list. */
function WhatItPays({ side, documentId }: { side: Side; documentId?: string }) {
  const { at } = useWorkspace().settings
  const contact = useWatch<PaymentFormInput, "contact">({ name: "contact" })
  const open = useApi(
    OpenDocumentsDocument,
    { at, kind: PAYMENTS[side].kind, contactId: contact?.id ?? "" },
    { enabled: contact !== null }
  )
  const { plural } = DOCUMENT_KINDS[side === "sales" ? "invoice" : "bill"]
  if (!contact) return null
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold tracking-tight">
        Open {plural.toLowerCase()}
      </h2>
      {open.isPending && <Skeleton className="h-24" />}
      {open.isError && <LoadError error={open.error} onRetry={() => open.refetch()} />}
      {open.data?.openDocuments.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Nothing is open. The whole amount becomes an advance for later.
        </p>
      )}
      {open.data && open.data.openDocuments.length > 0 && (
        <OpenList
          key={contact.id}
          side={side}
          rows={open.data.openDocuments}
          documentId={documentId}
        />
      )}
    </section>
  )
}

function OpenList({
  side,
  rows,
  documentId,
}: {
  side: Side
  rows: OpenDocument[]
  documentId?: string
}) {
  const { control, register, setValue, getValues } = useFormContext<PaymentFormInput>()
  const { errors } = useFormState({ control })
  const [amount, settles] = useWatch({ control, name: ["amount", "settles"] })
  const total = parseRupees(amount) ?? 0
  const used = sum(settles.map((entry) => parseRupees(entry?.amount ?? "") ?? 0))

  // Each row on screen needs its own entry in the form, with the amount to pay when it is known.
  useEffect(() => {
    const first = rows.find((row) => row.id === documentId)
    setValue(
      "settles",
      rows.map((row) => ({
        documentId: row.id,
        amount: row === first ? toRupeesText(row.open) : "",
        tds: "",
      }))
    )
    if (first && getValues("amount") === "") setValue("amount", toRupeesText(first.open))
  }, [rows, documentId, setValue, getValues])

  /** Less money comes when tax was held back, so the amounts follow by themselves. */
  function holdBack(index: number, text: string) {
    setValue(`settles.${index}.tds`, text, { shouldDirty: true })
    const held = parseRupees(text)
    const before = parseRupees(getValues(`settles.${index}.amount`)) ?? 0
    const after = Math.min(before, Math.max(rows[index].open - (held ?? 0), 0))
    if (held === null || after === before) return
    setValue(`settles.${index}.amount`, toRupeesText(after))
    // Only while the amount above is exactly what these lines add up to.
    if (total === used) setValue("amount", toRupeesText(total - before + after))
  }

  /** Pays the oldest first, until the money is used. */
  function spread() {
    let left = total
    rows.forEach((row, index) => {
      const held = parseRupees(getValues(`settles.${index}.tds`) ?? "") ?? 0
      const part = Math.min(left, Math.max(row.open - held, 0))
      left -= part
      setValue(`settles.${index}.amount`, part > 0 ? toRupeesText(part) : "")
    })
  }

  return (
    <>
      <div className="flex flex-col divide-y border-y">
        {rows.map((row, index) => (
          <div key={row.id} className="flex flex-col gap-3 py-3">
            <TextField
              className="grid grid-cols-[1fr_9rem] items-center gap-x-4"
              label={`${row.number}, due ${formatDate(row.dueDate)}, ${formatMoney(row.open)} open`}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0"
              registration={register(`settles.${index}.amount`)}
              error={errors.settles?.[index]?.amount}
            />
            {side === "sales" && (
              <TextField
                className="grid grid-cols-[1fr_9rem] items-center gap-x-4 [&_label]:font-normal [&_label]:text-muted-foreground"
                label={`TDS they held back, on ${formatMoney(row.taxable)} before GST`}
                inputMode="decimal"
                autoComplete="off"
                placeholder="0"
                registration={register(`settles.${index}.tds`, {
                  onChange: (event) => holdBack(index, String(event.target.value)),
                })}
                error={errors.settles?.[index]?.tds}
              />
            )}
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm">
        <p className={used > total ? "font-medium text-due" : "text-muted-foreground"}>
          {used > total
            ? `${formatMoney(used - total)} more than the amount above`
            : `${formatMoney(used)} used, ${formatMoney(total - used)} stays as an advance`}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={total === 0}
          onClick={spread}
        >
          Pay the oldest {side === "sales" ? "invoices" : "bills"} first
        </Button>
      </div>
    </>
  )
}
