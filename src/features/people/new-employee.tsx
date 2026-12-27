"use client"

import Link from "next/link"
import { FormProvider, useForm, type Resolver } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { toast } from "sonner"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { AddEmployeeDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import { useGoTo } from "@/lib/use-go-to"
import { addDays, addMonths, todayInIndia } from "@/shared/dates"
import {
  newEmployeeSchema,
  type NewEmployeeValues,
  type PersonInput,
} from "@/shared/people/people.schema"
import { EMPTY_PERSON, PersonFields } from "./person-fields"
import { PostingFields } from "./posting-fields"
import { toPosting, type PickedPosting } from "./posting-values"

type FormValues = PersonInput &
  PickedPosting & { code: string; joinedOn: string; probationUntil: string }

const check = zodResolver(newEmployeeSchema)
/** The form holds picked records. They become ids before the shared rules look at them. */
const resolver: Resolver<FormValues, unknown, NewEmployeeValues> = (
  values,
  context,
  options
) =>
  check({ ...values, ...toPosting(values) }, context as never, options as never) as never

export function NewEmployee() {
  const { settings, basePath, branch, openBranches } = useWorkspace()
  const { at } = settings
  const { goTo, isLeaving } = useGoTo()
  const refresh = useRefresh()
  const today = todayInIndia()
  const branches = openBranches.filter((entry) =>
    settings.can("employee.add", entry.slug)
  )
  const form = useForm<FormValues, unknown, NewEmployeeValues>({
    resolver,
    defaultValues: {
      ...EMPTY_PERSON,
      branchId: branch?.id ?? (branches.length === 1 ? branches[0].id : ""),
      jobTitle: "",
      department: "none",
      manager: null,
      code: "",
      joinedOn: today,
      probationUntil: addDays(addMonths(today, 6), -1),
    },
  })
  const { errors, isSubmitting } = form.formState
  if (branches.length === 0) return <NoAccess what="employees for changing" />

  const submit = form.handleSubmit(async (values) => {
    try {
      const { addEmployee: id } = await callApi(AddEmployeeDocument, { at, values })
      toast.success("Employee added")
      goTo(`${basePath}/people/employees/${id}`)
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })

  return (
    <FormProvider {...form}>
      <form noValidate onSubmit={submit} className="flex max-w-3xl flex-col gap-8">
        <PageHeader
          title="Add employee"
          description="They do not need a sign-in. With one they can check in and ask for leave themselves."
        >
          <Button type="button" variant="ghost" asChild>
            <Link href={`${basePath}/people/employees`}>Cancel</Link>
          </Button>
        </PageHeader>
        <section className="grid gap-5 sm:grid-cols-2">
          <PersonFields />
        </section>
        <section className="grid gap-5 sm:grid-cols-2">
          <h2 className="text-lg font-semibold tracking-tight sm:col-span-2">Work</h2>
          <PostingFields />
          <TextField
            label="First day"
            type="date"
            registration={form.register("joinedOn")}
            error={errors.joinedOn}
          />
          <TextField
            label="Probation until"
            type="date"
            hint="Leave empty when there is none."
            registration={form.register("probationUntil")}
            error={errors.probationUntil}
          />
          <TextField
            label="Employee code"
            hint="Leave empty for the next number of the branch."
            registration={form.register("code")}
            error={errors.code}
          />
        </section>
        <FieldError errors={[errors.root]} />
        <SubmitButton pending={isSubmitting || isLeaving} className="self-start">
          Add employee
        </SubmitButton>
      </form>
    </FormProvider>
  )
}
