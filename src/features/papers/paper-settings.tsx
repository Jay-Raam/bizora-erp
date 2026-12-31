"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm } from "react-hook-form"
import { toast } from "sonner"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { SubmitButton } from "@/components/common/submit-button"
import { TextAreaField } from "@/components/common/text-area-field"
import { TextField } from "@/components/common/text-field"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SavePaperDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import { IMAGE_KINDS } from "@/shared/documents/branding"
import {
  paperSchema,
  type PaperSettings,
} from "@/shared/documents/document-settings.schema"
import { ImageField } from "./image-field"
import { PaymentDetailsForm } from "./payment-details-form"
import { ReminderSettingsForm } from "./reminder-settings"
import { pictureOf, useDocumentSettings, type Settings } from "./use-document-settings"

const LOGOS = IMAGE_KINDS.filter((kind) => kind !== "signature")

/** Everything that is printed on invoices, orders and other papers. */
export function PaperSettingsPage() {
  const allowed = useWorkspace().canEverywhere("papers.edit")
  const query = useDocumentSettings(allowed)
  if (!allowed) return <NoAccess what="papers and the logo" />
  if (query.isPending) return <Skeleton className="h-96 max-w-3xl" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const settings = query.data.documentSettings

  return (
    <div className="flex max-w-3xl flex-col gap-12">
      <PageHeader
        title="Papers and logo"
        description="What stands on invoices, orders, bills and emails of this organisation"
      />
      <Section title="Logo" hint="PNG or JPG, 2 MB at most.">
        {LOGOS.map((kind) => (
          <ImageField key={kind} kind={kind} image={pictureOf(settings, kind)} />
        ))}
      </Section>
      <Section
        title="Signature"
        hint="Goes on a paper only when somebody with that right chooses it. The history shows each time."
      >
        <ImageField kind="signature" image={pictureOf(settings, "signature")} />
      </Section>
      <Section
        title="Payment details"
        hint="Printed on invoices, so that customers can pay."
      >
        <PaymentDetailsForm payment={settings.payment} />
      </Section>
      <Section
        title="Payment reminders"
        hint="Asks customers for the money of invoices that are not paid."
      >
        <ReminderSettingsForm />
      </Section>
      <Section
        title="Text and color"
        hint="An issued invoice keeps the terms of the day it was issued."
      >
        <PaperForm settings={settings} />
      </Section>
    </div>
  )
}

function Section({
  title,
  hint,
  children,
}: {
  title: string
  hint: string
  children: React.ReactNode
}) {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
      {children}
    </section>
  )
}

const valuesOf = (settings: Settings): PaperSettings => ({
  color: settings.color,
  thanks: settings.thanks,
  terms: {
    invoice: settings.terms.invoice,
    quote: settings.terms.quote,
    purchaseOrder: settings.terms.purchaseOrder,
  },
  signatoryName: settings.signatoryName,
  signatoryTitle: settings.signatoryTitle,
})

function PaperForm({ settings }: { settings: Settings }) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const form = useForm<PaperSettings>({
    resolver: zodResolver(paperSchema),
    defaultValues: valuesOf(settings),
  })
  const { errors, isSubmitting, isDirty } = form.formState
  const submit = form.handleSubmit(async (values) => {
    try {
      await callApi(SavePaperDocument, { at, values })
      toast.success("Saved")
      form.reset(values)
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })
  return (
    <form noValidate onSubmit={submit}>
      <FieldGroup>
        <TextAreaField
          label="Terms and conditions on invoices"
          rows={4}
          registration={form.register("terms.invoice")}
          error={errors.terms?.invoice}
        />
        <TextAreaField
          label="Terms and conditions on quotes"
          rows={3}
          registration={form.register("terms.quote")}
          error={errors.terms?.quote}
        />
        <TextAreaField
          label="Terms and conditions on purchase orders"
          rows={3}
          registration={form.register("terms.purchaseOrder")}
          error={errors.terms?.purchaseOrder}
        />
        <TextField
          label="Thank-you line"
          registration={form.register("thanks")}
          error={errors.thanks}
        />
        <div className="grid gap-5 sm:grid-cols-2">
          <TextField
            label="Who signs"
            registration={form.register("signatoryName")}
            error={errors.signatoryName}
          />
          <TextField
            label="Job title"
            registration={form.register("signatoryTitle")}
            error={errors.signatoryTitle}
          />
        </div>
        <Controller
          control={form.control}
          name="color"
          render={({ field }) => (
            <Field data-invalid={!!errors.color}>
              <FieldLabel htmlFor="color">Color</FieldLabel>
              <div className="flex gap-2">
                <Input
                  type="color"
                  aria-label="Pick a color"
                  className="h-9 w-14 p-1"
                  value={/^#[0-9a-f]{6}$/i.test(field.value) ? field.value : "#000000"}
                  onChange={field.onChange}
                />
                <Input
                  id="color"
                  className="h-9 w-32 bg-background"
                  aria-invalid={!!errors.color}
                  {...field}
                />
              </div>
              <FieldDescription>
                For the band at the top, with white text on it.
              </FieldDescription>
              <FieldError errors={[errors.color]} />
            </Field>
          )}
        />
        <FieldError errors={[errors.root]} />
        <SubmitButton
          size="default"
          className="self-start"
          pending={isSubmitting}
          disabled={!isDirty || isSubmitting}
        >
          Save changes
        </SubmitButton>
      </FieldGroup>
    </form>
  )
}
