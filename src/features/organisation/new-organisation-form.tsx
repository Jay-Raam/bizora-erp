"use client"

import { BackLink } from "@/components/common/back-link"

import { useState } from "react"
import Link from "next/link"
import { zodResolver } from "@hookform/resolvers/zod"
import { FormProvider, useForm, type UseFormReturn } from "react-hook-form"
import { z } from "zod"
import { ContextField } from "@/components/common/context-field"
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
import { CreateOrganisationDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { uploadImage } from "@/lib/images"
import { openFresh } from "@/lib/open-fresh"
import { IMAGE_TYPES, LARGEST_IMAGE } from "@/shared/documents/branding"
import {
  branchSchema,
  organisationDetailsSchema,
  type BranchValues,
} from "@/shared/organisation/organisation.schema"
import {
  EMPTY_PROFILE,
  profileFormSchema,
  toProfileForm,
} from "@/shared/organisation/profile.schema"
import { BranchFields } from "./branch-fields"
import { ProfileFields } from "./profile-fields"

const formSchema = z.object({
  organisation: organisationDetailsSchema,
  branch: branchSchema,
  profile: profileFormSchema,
})

export function NewOrganisationForm({ canAddLogo }: { canAddLogo: boolean }) {
  const [file, setFile] = useState<File | null>(null)
  const [logoProblem, setLogoProblem] = useState<string | null>(null)
  const form = useForm<z.input<typeof formSchema>, unknown, z.output<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      organisation: { name: "", trade: "" },
      branch: {
        name: "",
        code: "",
        stateCode: "",
        gstin: "",
        address: "",
        phone: "",
        contact: "",
      },
      profile: toProfileForm(EMPTY_PROFILE),
    },
  })
  const { errors, isSubmitting } = form.formState

  const submit = form.handleSubmit(async ({ organisation, branch, profile }) => {
    // Checked before anything is created, because afterwards it is too late to choose again.
    if (file && file.size > LARGEST_IMAGE)
      return setLogoProblem("A picture can have 2 MB at most.")
    try {
      const { createOrganisation: slug } = await callApi(CreateOrganisationDocument, {
        organisation: { ...organisation, profile },
        branch,
      })
      // The organisation is there by now. A picture that cannot be read can be added in Settings.
      if (file)
        await uploadImage({ organisation: slug, kind: "logo", file }).catch(
          () => undefined
        )
      openFresh(`/organisations/${slug}`)
    } catch (error) {
      showFormError(form, error)
    }
  })

  return (
    <FormProvider {...form}>
      <form noValidate onSubmit={submit} data-wide>
        <BackLink href="/organisations">Organisations</BackLink>
        <h1 className="text-3xl font-semibold tracking-tight">New organisation</h1>
        <p className="mt-2 mb-8 max-w-prose text-muted-foreground">
          An organisation has its own books. Only its name and first branch are needed
          now. The rest, and the logo, can also come later in Settings.
        </p>
        <FieldGroup className="gap-10">
          <FieldSet>
            <FieldLegend>Organisation</FieldLegend>
            <div className="grid gap-5 sm:grid-cols-2">
              <ContextField
                name="organisation.name"
                label="Name"
                autoComplete="organization"
              />
              <ContextField
                name="organisation.trade"
                label="What it does"
                placeholder="Fabric and garments"
              />
              {canAddLogo && (
                <Field data-invalid={logoProblem !== null} className="sm:col-span-2">
                  <FieldLabel htmlFor="logo">Logo</FieldLabel>
                  <Input
                    id="logo"
                    type="file"
                    accept={IMAGE_TYPES.join(",")}
                    className="bg-background"
                    aria-invalid={logoProblem !== null}
                    onChange={(event) => {
                      setFile(event.target.files?.[0] ?? null)
                      setLogoProblem(null)
                    }}
                  />
                  <FieldDescription>PNG or JPG, 2 MB at most.</FieldDescription>
                  <FieldError>{logoProblem}</FieldError>
                </Field>
              )}
            </div>
          </FieldSet>
          <FieldSet>
            <FieldLegend>First branch (head office)</FieldLegend>
            <BranchFields
              form={form as unknown as UseFormReturn<{ branch: BranchValues }>}
            />
          </FieldSet>
          <ProfileFields />
          <FieldError errors={[errors.root]} />
          <div className="flex gap-2">
            <SubmitButton pending={isSubmitting}>Create organisation</SubmitButton>
            <Button variant="ghost" size="lg" asChild>
              <Link href="/organisations">Cancel</Link>
            </Button>
          </div>
        </FieldGroup>
      </form>
    </FormProvider>
  )
}
