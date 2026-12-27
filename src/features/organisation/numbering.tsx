"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { FormProvider, useForm } from "react-hook-form"
import { toast } from "sonner"
import { ContextField } from "@/components/common/context-field"
import { SubmitButton } from "@/components/common/submit-button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { FieldError } from "@/components/ui/field"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SetBranchPrefixesDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import { prefixesSchema, type Prefixes } from "@/shared/onboarding/setup.schema"
import type { Branch } from "./use-profile"

/** How invoice, order and bill numbers of each branch begin. */
export function Numbering({ branches }: { branches: Branch[] }) {
  return (
    <section className="flex max-w-2xl flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        A prefix of up to 6 letters or numbers, different for each branch. Invoice 7 with
        the prefix INV is INV/2627/0007. Without one, the number begins with the branch
        code. It changes only new papers.
      </p>
      {branches
        .filter((branch) => !branch.closed)
        .map((branch) => (
          <BranchPrefixes key={branch.id} branch={branch} />
        ))}
    </section>
  )
}

function BranchPrefixes({ branch }: { branch: Branch }) {
  const { settings } = useWorkspace()
  const refresh = useRefresh()
  const form = useForm<Prefixes>({
    resolver: zodResolver(prefixesSchema),
    defaultValues: {
      invoice: branch.invoicePrefix,
      po: branch.poPrefix,
      bill: branch.billPrefix,
    },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async (values) => {
    try {
      await callApi(SetBranchPrefixesDocument, {
        at: settings.at,
        id: branch.id,
        ...values,
      })
      toast.success(`Prefixes of ${branch.name} saved`)
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })
  return (
    <Card>
      <CardHeader>
        <CardTitle>{branch.name}</CardTitle>
        <CardDescription>Branch code {branch.code}</CardDescription>
      </CardHeader>
      <CardContent>
        <FormProvider {...form}>
          <form noValidate onSubmit={submit} className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <ContextField
                name="invoice"
                id={`invoice-${branch.id}`}
                label="Invoice"
                className="[&_input]:uppercase"
              />
              <ContextField
                name="po"
                id={`po-${branch.id}`}
                label="Purchase order"
                className="[&_input]:uppercase"
              />
              <ContextField
                name="bill"
                id={`bill-${branch.id}`}
                label="Bill"
                className="[&_input]:uppercase"
              />
            </div>
            <FieldError errors={[errors.root]} />
            <SubmitButton
              size="default"
              className="self-start"
              pending={isSubmitting}
              aria-label={`Save the prefixes of ${branch.name}`}
            >
              Save
            </SubmitButton>
          </form>
        </FormProvider>
      </CardContent>
    </Card>
  )
}
