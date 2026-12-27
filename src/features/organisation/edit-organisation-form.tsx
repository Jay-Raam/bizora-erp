"use client"

import Link from "next/link"
import { zodResolver } from "@hookform/resolvers/zod"
import { FormProvider, useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"
import { BackLink } from "@/components/common/back-link"
import { ContextField } from "@/components/common/context-field"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { SelectField } from "@/components/common/select-field"
import { SubmitButton } from "@/components/common/submit-button"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { FieldError, FieldGroup, FieldLegend, FieldSet } from "@/components/ui/field"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { UpdateOrganisationDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import { useGoTo } from "@/lib/use-go-to"
import { organisationDetailsSchema } from "@/shared/organisation/organisation.schema"
import {
  profileFormSchema,
  toProfileForm,
  type OrganisationProfile,
} from "@/shared/organisation/profile.schema"
import { MFA_RULES } from "./organisation-settings"
import { ProfileFields } from "./profile-fields"
import { useOrganisation, useProfile, type Organisation } from "./use-profile"

export function OrganisationEditor() {
  const allowed = useWorkspace().canEverywhere("organisation.edit")
  const details = useOrganisation()
  const profile = useProfile()
  if (!allowed || !profile.allowed) return <NoAccess what="changing the organisation" />
  if (details.isError)
    return <LoadError error={details.error} onRetry={() => details.refetch()} />
  if (profile.error)
    return <LoadError error={profile.error} onRetry={() => profile.refetch()} />
  if (!details.data || !profile.data) return <Skeleton className="h-96 max-w-4xl" />
  return (
    <EditForm
      details={details.data.organisation}
      profile={profile.data.profile}
      locked={profile.data.locked}
    />
  )
}

const formSchema = z.object({
  organisation: organisationDetailsSchema,
  mfaPolicy: z.enum(["everyone", "sensitive", "optional"]),
  profile: profileFormSchema,
})

function EditForm({
  details,
  profile,
  locked,
}: {
  details: Organisation
  profile: OrganisationProfile
  locked: boolean
}) {
  const { settings, basePath } = useWorkspace()
  const refresh = useRefresh()
  const { goTo, isLeaving } = useGoTo()
  const page = `${basePath}/settings/organisation`
  const form = useForm<z.input<typeof formSchema>, unknown, z.output<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      organisation: { name: details.name, trade: details.trade },
      mfaPolicy: details.mfaPolicy,
      profile: toProfileForm(profile),
    },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async ({ organisation, ...values }) => {
    try {
      await callApi(UpdateOrganisationDocument, {
        at: settings.at,
        values: organisation,
        ...values,
      })
      toast.success("Organisation saved")
      goTo(page)
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })

  return (
    <FormProvider {...form}>
      <form noValidate onSubmit={submit} className="flex max-w-4xl flex-col gap-8">
        <div>
          <BackLink href={page}>Organisation</BackLink>
          <PageHeader title={`Edit ${details.name}`} />
        </div>
        <FieldGroup className="gap-10">
          {locked && (
            <Alert>
              <AlertDescription>
                Name, legal name, PAN and registered address were locked at setup. The
                platform admin can unlock them.
              </AlertDescription>
            </Alert>
          )}
          <FieldSet>
            <FieldLegend>Organisation</FieldLegend>
            <div className="grid gap-5 sm:grid-cols-2">
              <ContextField name="organisation.name" label="Name" readOnly={locked} />
              <ContextField name="organisation.trade" label="What it does" />
              <SelectField
                control={form.control}
                name="mfaPolicy"
                label="Who must use an authenticator app"
                hint="People without one set it up the next time they open this organisation."
                options={Object.entries(MFA_RULES).map(([value, label]) => ({
                  value,
                  label,
                }))}
              />
            </div>
          </FieldSet>
          <ProfileFields locked={locked} />
          <FieldError errors={[errors.root]} />
          <div className="flex gap-2">
            <SubmitButton size="default" pending={isSubmitting || isLeaving}>
              Save changes
            </SubmitButton>
            <Button variant="ghost" asChild>
              <Link href={page}>Cancel</Link>
            </Button>
          </div>
        </FieldGroup>
      </form>
    </FormProvider>
  )
}
