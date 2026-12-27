"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { FormProvider, useForm } from "react-hook-form"
import { toast } from "sonner"
import { SubmitButton } from "@/components/common/submit-button"
import { FieldError } from "@/components/ui/field"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ChangePersonDocument, type EmployeeQuery } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import {
  personSchema,
  type PersonInput,
  type PersonValues,
} from "@/shared/people/people.schema"
import { PersonFields } from "./person-fields"

export function PersonSheet({
  employee,
  onClose,
}: {
  employee: EmployeeQuery["employee"]
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const form = useForm<PersonInput, unknown, PersonValues>({
    resolver: zodResolver(personSchema),
    defaultValues: {
      name: employee.name,
      email: employee.email,
      phone: employee.phone,
      address: employee.private?.address ?? "",
      birthDate: employee.private?.birthDate ?? "",
      emergencyName: employee.private?.emergencyName ?? "",
      emergencyPhone: employee.private?.emergencyPhone ?? "",
    },
  })
  const submit = form.handleSubmit(async (values) => {
    try {
      await callApi(ChangePersonDocument, { at, id: employee.id, values })
      toast.success("Changes saved")
      onClose()
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full sm:max-w-lg">
        <SheetHeader>
          <SheetTitle className="text-lg">Edit {employee.name}</SheetTitle>
          <SheetDescription>
            Home address, date of birth and emergency contact are seen only by HR and by
            them.
          </SheetDescription>
        </SheetHeader>
        <FormProvider {...form}>
          <form
            id="person"
            noValidate
            onSubmit={submit}
            className="grid flex-1 auto-rows-min gap-5 overflow-y-auto px-4 sm:grid-cols-2"
          >
            <PersonFields />
          </form>
        </FormProvider>
        <SheetFooter>
          <FieldError errors={[form.formState.errors.root]} />
          <SubmitButton
            form="person"
            size="default"
            pending={form.formState.isSubmitting}
          >
            Save changes
          </SubmitButton>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
