"use client"

import Link from "next/link"
import { zodResolver } from "@hookform/resolvers/zod"
import { FormProvider, useForm } from "react-hook-form"
import { z } from "zod"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import { FieldError, FieldGroup } from "@/components/ui/field"
import { RequestOrganisationDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { openFresh } from "@/lib/open-fresh"
import {
  companyFormSchema,
  type CompanyFormInput,
  EMPTY_COMPANY,
  REVIEW_NOTE,
} from "@/shared/onboarding/company.schema"
import { CompanyFields } from "./company-fields"

const formSchema = z.object({ company: companyFormSchema })

/**
 * For somebody who already has an account and no organisation of their own. A request that was
 * rejected comes back filled in, to be corrected.
 */
export function RequestForm({ earlier }: { earlier: CompanyFormInput | null }) {
  const form = useForm<z.input<typeof formSchema>, unknown, z.output<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: { company: earlier ?? EMPTY_COMPANY },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async (values) => {
    try {
      await callApi(RequestOrganisationDocument, values)
      openFresh("/organisations")
    } catch (error) {
      showFormError(form, error, "company.")
    }
  })
  return (
    <FormProvider {...form}>
      <form noValidate onSubmit={submit}>
        <h1 className="mb-2 text-3xl font-semibold tracking-tight">
          Register your organisation
        </h1>
        <p className="mb-8 text-muted-foreground">{REVIEW_NOTE}</p>
        <FieldGroup>
          <CompanyFields />
          <FieldError errors={[errors.root]} />
          <div className="flex gap-2">
            <SubmitButton pending={isSubmitting}>Send request</SubmitButton>
            <Button variant="ghost" size="lg" asChild>
              <Link href="/organisations">Cancel</Link>
            </Button>
          </div>
        </FieldGroup>
      </form>
    </FormProvider>
  )
}
