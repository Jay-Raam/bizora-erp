"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { useForm, type Control } from "react-hook-form"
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
import { InvitePersonDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import { inviteSchema, type InviteValues } from "@/shared/organisation/role.schema"
import { PlaceFields, type RolePlace } from "./place-fields"
import { useRoles } from "@/features/roles/use-roles"

export function InviteDialog({ onClose }: { onClose: () => void }) {
  const { settings, branch } = useWorkspace()
  const roles = useRoles()
  const refresh = useRefresh()
  const form = useForm<InviteValues>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { email: "", roleId: "", branchId: branch?.id ?? null },
  })
  const { errors, isSubmitting } = form.formState

  const submit = form.handleSubmit(async (values) => {
    try {
      await callApi(InvitePersonDocument, {
        at: settings.at,
        ...values,
      })
      toast.success("Invite sent")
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
          <DialogTitle>Invite person</DialogTitle>
          <DialogDescription>
            They join by signing in with this email address, within 7 days.
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={submit} className="flex flex-col gap-5">
          <TextField
            label="Email"
            type="email"
            autoComplete="off"
            registration={form.register("email")}
            error={errors.email}
          />
          <PlaceFields
            right="team.add"
            control={form.control as unknown as Control<RolePlace>}
            errors={errors}
            roles={roles.data ?? []}
          />
          <FieldError errors={[errors.root]} />
          <DialogFooter>
            <SubmitButton size="default" pending={isSubmitting}>
              Send invite
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
