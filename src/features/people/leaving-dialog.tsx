"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { FieldError } from "@/components/ui/field"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SetLeavingDocument, type EmployeeQuery } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import { addMonths, todayInIndia } from "@/shared/dates"
import { leavingSchema, type LeavingValues } from "@/shared/people/people.schema"

export function LeavingDialog({
  employee,
  onClose,
}: {
  employee: EmployeeQuery["employee"]
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const today = todayInIndia()
  const form = useForm<LeavingValues>({
    resolver: zodResolver(leavingSchema),
    defaultValues: {
      resignedOn: employee.resignedOn ?? today,
      lastDay: employee.lastDay ?? addMonths(today, 1),
    },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async (values) => {
    try {
      await callApi(SetLeavingDocument, { at, id: employee.id, values })
      toast.success("Last day saved")
      onClose()
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{employee.name} is leaving</DialogTitle>
          <DialogDescription>
            {employee.hasSignIn
              ? "After the last day their access to this organisation ends by itself."
              : "The usual tasks for leaving are added to their page."}
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={submit} className="flex flex-col gap-5">
          <div className="grid grid-cols-2 gap-4">
            <TextField
              label="Notice given"
              type="date"
              registration={form.register("resignedOn")}
              error={errors.resignedOn}
            />
            <TextField
              label="Last day"
              type="date"
              registration={form.register("lastDay")}
              error={errors.lastDay}
            />
          </div>
          <FieldError errors={[errors.root]} />
          <DialogFooter>
            <SubmitButton size="default" pending={isSubmitting}>
              Save last day
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
