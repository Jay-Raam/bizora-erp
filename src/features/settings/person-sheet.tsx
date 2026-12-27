"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { XIcon } from "lucide-react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { ConfirmButton } from "@/components/common/confirm-button"
import { DividedList } from "@/components/common/divided-list"
import { SubmitButton } from "@/components/common/submit-button"
import { FieldError } from "@/components/ui/field"
import { Button } from "@/components/ui/button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  GiveRoleDocument,
  RemovePersonDocument,
  TakeRoleDocument,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useChange, useRefresh } from "@/lib/use-change"
import { inviteSchema } from "@/shared/organisation/role.schema"
import { PlaceFields, type RolePlace } from "./place-fields"
import type { Person } from "./team-settings"
import { useRoles } from "@/features/roles/use-roles"

const roleSchema = inviteSchema.omit({ email: true })

/** One person's roles, with ways to add and take them away. */
export function PersonSheet({
  person,
  onClose,
}: {
  person: Person
  onClose: () => void
}) {
  const { settings, user, canEverywhere } = useWorkspace()
  const { at, can } = settings
  const take = useChange(TakeRoleDocument, "Role taken away")
  const remove = useChange(RemovePersonDocument, `${person.name} was removed`)
  const isMe = person.email === user.email
  const changeable = !person.isOwner && !isMe
  const editable = can("team.edit") && changeable

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle className="text-lg">{person.name}</SheetTitle>
          <SheetDescription>{person.email}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-1 flex-col gap-8 overflow-y-auto px-4">
          {person.isOwner ? (
            <p className="text-sm">Owners can do everything in every branch.</p>
          ) : (
            <DividedList>
              {person.roles.map((held) => (
                <Item key={held.id} className="px-1 py-3">
                  <ItemContent>
                    <ItemTitle>{held.role}</ItemTitle>
                    <ItemDescription>{held.branch ?? "All branches"}</ItemDescription>
                  </ItemContent>
                  {editable && (
                    <ItemActions>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Take away ${held.role}, ${held.branch ?? "all branches"}`}
                        disabled={take.isPending}
                        onClick={() => take.mutate({ at, id: held.id })}
                      >
                        <XIcon />
                      </Button>
                    </ItemActions>
                  )}
                </Item>
              ))}
            </DividedList>
          )}
          {isMe && !person.isOwner && (
            <p className="text-sm text-muted-foreground">
              You cannot change your own roles. Ask another admin.
            </p>
          )}
          {editable && <GiveRoleForm person={person} />}
        </div>
        {changeable && canEverywhere("team.delete") && (
          <SheetFooter>
            <ConfirmButton
              variant="outline"
              size="default"
              label="Remove from organisation"
              title={`Remove ${person.name}?`}
              description="They lose access at once. What they did stays in history."
              confirmLabel="Remove person"
              onConfirm={() =>
                remove.mutate({ at, userId: person.id }, { onSuccess: onClose })
              }
            />
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  )
}

function GiveRoleForm({ person }: { person: Person }) {
  const { settings, branch } = useWorkspace()
  const roles = useRoles()
  const refresh = useRefresh()
  const form = useForm<RolePlace>({
    resolver: zodResolver(roleSchema),
    defaultValues: { roleId: "", branchId: branch?.id ?? null },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async (values) => {
    try {
      await callApi(GiveRoleDocument, {
        at: settings.at,
        userId: person.id,
        ...values,
      })
      toast.success("Role given")
      form.reset()
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <h3 className="font-semibold">Give another role</h3>
      <PlaceFields
        right="team.edit"
        control={form.control}
        errors={errors}
        roles={roles.data ?? []}
      />
      <FieldError errors={[errors.root]} />
      <SubmitButton size="default" className="self-start" pending={isSubmitting}>
        Give role
      </SubmitButton>
    </form>
  )
}
