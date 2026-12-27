"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"
import { SubmitButton } from "@/components/common/submit-button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { FieldError } from "@/components/ui/field"
import { BranchFields } from "@/features/organisation/branch-fields"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AddBranchDocument,
  UpdateBranchDocument,
  type OrganisationSettingsQuery,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import {
  branchSchema,
  type BranchValues,
} from "@/shared/organisation/organisation.schema"

type Branch = OrganisationSettingsQuery["organisation"]["branches"][number]

/** Adds a branch, or edits the one given. */
export function BranchDialog({
  branch,
  onClose,
}: {
  branch: Branch | null
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const form = useForm<{ branch: BranchValues }>({
    resolver: zodResolver(z.object({ branch: branchSchema })),
    defaultValues: {
      branch: {
        name: branch?.name ?? "",
        code: branch?.code ?? "",
        stateCode: branch?.stateCode ?? "",
        gstin: branch?.gstin ?? "",
        address: branch?.address ?? "",
        phone: branch?.phone ?? "",
        contact: branch?.contact ?? "",
      },
    },
  })

  const submit = form.handleSubmit(async ({ branch: typed }) => {
    try {
      if (branch)
        await callApi(UpdateBranchDocument, {
          at,
          id: branch.id,
          values: { ...typed, code: branch.code },
        })
      else await callApi(AddBranchDocument, { at, values: typed })
      toast.success(branch ? "Branch saved" : "Branch added")
      onClose()
      await refresh()
    } catch (error) {
      showFormError(form, error, "branch.")
    }
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{branch ? `Edit ${branch.name}` : "Add branch"}</DialogTitle>
        </DialogHeader>
        <form noValidate onSubmit={submit} className="flex flex-col gap-5">
          <BranchFields form={form} codeReadOnly={branch !== null} />
          <FieldError errors={[form.formState.errors.root]} />
          <DialogFooter>
            <SubmitButton size="default" pending={form.formState.isSubmitting}>
              {branch ? "Save changes" : "Add branch"}
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
