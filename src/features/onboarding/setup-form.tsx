"use client"

import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { FormProvider, useForm } from "react-hook-form"
import type { z } from "zod"
import { ContextField } from "@/components/common/context-field"
import { Facts } from "@/components/common/facts"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { OrganisationFacts } from "@/features/organisation/organisation-facts"
import { ProfileFields } from "@/features/organisation/profile-fields"
import { CompleteSetupDocument } from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { uploadImage } from "@/lib/images"
import { openFresh } from "@/lib/open-fresh"
import { IMAGE_TYPES, LARGEST_IMAGE } from "@/shared/documents/branding"
import { setupFormSchema, type SetupFormInput } from "@/shared/onboarding/setup.schema"
import {
  toProfileForm,
  type OrganisationProfile,
} from "@/shared/organisation/profile.schema"

type Values = z.output<typeof setupFormSchema>

/** The first sign-in of a new company: fill in, review, then confirm and lock. */
export function SetupForm({
  organisation,
  branch,
  name,
  gstin,
  profile,
}: {
  organisation: string
  /** Where work begins once it is locked. */
  branch: string
  name: string
  gstin: string
  profile: OrganisationProfile
}) {
  const [review, setReview] = useState<Values | null>(null)
  const [logo, setLogo] = useState<File | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [isSaving, setSaving] = useState(false)
  const form = useForm<SetupFormInput, unknown, Values>({
    resolver: zodResolver(setupFormSchema),
    defaultValues: { name, gstin, profile: toProfileForm(profile) },
  })

  const check = form.handleSubmit((values) => {
    if (logo && logo.size > LARGEST_IMAGE)
      return setProblem("A picture can have 2 MB at most.")
    setProblem(null)
    setReview(values)
    window.scrollTo({ top: 0 })
  })

  async function lock(values: Values) {
    setSaving(true)
    try {
      await callApi(CompleteSetupDocument, { at: { organisation }, ...values })
      // Locked by now. A picture that cannot be read can be added in Settings.
      if (logo)
        await uploadImage({ organisation, kind: "logo", file: logo }).catch(
          () => undefined
        )
      openFresh(`/o/${organisation}/b/${branch}`)
    } catch (error) {
      setProblem(messageOf(error))
      setSaving(false)
    }
  }

  if (review)
    return (
      <div className="flex flex-col gap-8" data-wide>
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Check everything</h1>
          <p className="mt-2 max-w-prose text-muted-foreground">
            After you confirm, the organisation name, legal name, GSTIN, PAN and
            registered address are locked. Only the platform admin can open them again.
          </p>
        </div>
        <Facts
          facts={[
            { label: "Organisation name", value: review.name },
            { label: "GSTIN", value: review.gstin || "Not registered for GST" },
            { label: "Logo", value: logo?.name ?? "None" },
          ]}
        />
        <OrganisationFacts profile={review.profile} />
        <FieldError>{problem}</FieldError>
        <div className="flex gap-2">
          <SubmitButton
            type="button"
            pending={isSaving}
            disabled={isSaving}
            onClick={() => lock(review)}
          >
            Confirm and lock
          </SubmitButton>
          <Button variant="ghost" size="lg" onClick={() => setReview(null)}>
            Back
          </Button>
        </div>
      </div>
    )

  return (
    <FormProvider {...form}>
      <form noValidate onSubmit={check} data-wide>
        <h1 className="text-3xl font-semibold tracking-tight">
          Set up your organisation
        </h1>
        <p className="mt-2 mb-8 max-w-prose text-muted-foreground">
          Needed: legal name, type, registered address, company email, mobile and one
          contact person. The rest can wait. You check it all once before it is locked.
        </p>
        <FieldGroup className="gap-10">
          <FieldSet>
            <FieldLegend>Organisation</FieldLegend>
            <div className="grid gap-5 sm:grid-cols-2">
              <ContextField name="name" label="Organisation name" />
              <ContextField
                name="gstin"
                label="GSTIN"
                hint="Leave empty if you are not registered for GST."
                className="[&_input]:uppercase"
              />
              <Field className="sm:col-span-2">
                <FieldLabel htmlFor="logo">Logo</FieldLabel>
                <Input
                  id="logo"
                  type="file"
                  accept={IMAGE_TYPES.join(",")}
                  className="bg-background"
                  onChange={(event) => setLogo(event.target.files?.[0] ?? null)}
                />
                <FieldDescription>PNG or JPG, 2 MB at most.</FieldDescription>
              </Field>
            </div>
          </FieldSet>
          <ProfileFields />
          <FieldError>{problem}</FieldError>
          <Button type="submit" size="lg" className="self-start">
            Review
          </Button>
        </FieldGroup>
      </form>
    </FormProvider>
  )
}
