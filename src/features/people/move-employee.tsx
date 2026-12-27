"use client"

import Link from "next/link"
import { zodResolver } from "@hookform/resolvers/zod"
import { FormProvider, useForm, type Resolver } from "react-hook-form"
import { toast } from "sonner"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  EmployeeDocument,
  MoveEmployeeDocument,
  type EmployeeQuery,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useApi } from "@/lib/use-api"
import { useRefresh } from "@/lib/use-change"
import { useGoTo } from "@/lib/use-go-to"
import { todayInIndia } from "@/shared/dates"
import { moveSchema, type MoveValues } from "@/shared/people/people.schema"
import { PostingFields } from "./posting-fields"
import { toPosting, type PickedPosting } from "./posting-values"

type FormValues = PickedPosting & { startsOn: string }

const check = zodResolver(moveSchema)
const resolver: Resolver<FormValues, unknown, MoveValues> = (values, context, options) =>
  check(
    { ...toPosting(values), startsOn: values.startsOn },
    context as never,
    options as never
  ) as never

/** Another branch, department, job or manager from a day on. */
export function MoveEmployee({ id }: { id: string }) {
  const { settings } = useWorkspace()
  const allowed = settings.can("employee.edit")
  const query = useApi(EmployeeDocument, { at: settings.at, id }, { enabled: allowed })
  if (!allowed) return <NoAccess what="employees for changing" />
  if (query.isPending) return <Skeleton className="h-80 max-w-3xl" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  return <MoveForm employee={query.data.employee} />
}

function MoveForm({ employee }: { employee: EmployeeQuery["employee"] }) {
  const { settings, basePath } = useWorkspace()
  const { goTo, isLeaving } = useGoTo()
  const refresh = useRefresh()
  const [now] = employee.postings
  const page = `${basePath}/people/employees/${employee.id}`
  const form = useForm<FormValues, unknown, MoveValues>({
    resolver,
    defaultValues: {
      branchId: now.branchId,
      jobTitle: now.jobTitle,
      department: now.departmentId ?? "none",
      manager: employee.managerId
        ? { id: employee.managerId, name: employee.manager ?? "" }
        : null,
      startsOn: todayInIndia(),
    },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async (values) => {
    try {
      await callApi(MoveEmployeeDocument, { at: settings.at, id: employee.id, values })
      toast.success("Change saved")
      goTo(page)
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })
  return (
    <FormProvider {...form}>
      <form noValidate onSubmit={submit} className="flex max-w-3xl flex-col gap-6">
        <PageHeader
          title={`Change the work of ${employee.name}`}
          description="Days before the first day keep the branch and job they had."
        >
          <Button type="button" variant="ghost" asChild>
            <Link href={page}>Cancel</Link>
          </Button>
        </PageHeader>
        <div className="grid gap-5 sm:grid-cols-2">
          <PostingFields />
          <TextField
            label="From"
            type="date"
            max={todayInIndia()}
            registration={form.register("startsOn")}
            error={errors.startsOn}
          />
        </div>
        <FieldError errors={[errors.root]} />
        <SubmitButton pending={isSubmitting || isLeaving} className="self-start">
          Save change
        </SubmitButton>
      </form>
    </FormProvider>
  )
}
