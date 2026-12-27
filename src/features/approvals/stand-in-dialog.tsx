"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm } from "react-hook-form"
import { toast } from "sonner"
import { DividedList } from "@/components/common/divided-list"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AddStandInDocument,
  CancelStandInDocument,
  ColleaguesDocument,
  MyStandInsDocument,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useApi } from "@/lib/use-api"
import { useChange, useRefresh } from "@/lib/use-change"
import { standInSchema, type StandInValues } from "@/shared/approvals/approval.schema"
import { formatDate, todayInIndia } from "@/shared/dates"

/** Lets a colleague decide in this person's place while they are away. */
export function StandInDialog({ onClose }: { onClose: () => void }) {
  const { at } = useWorkspace().settings
  const colleagues = useApi(ColleaguesDocument, { at })
  const current = useApi(MyStandInsDocument, { at })
  const cancel = useChange(CancelStandInDocument, "Stand-in cancelled")
  const refresh = useRefresh()
  const form = useForm<StandInValues>({
    resolver: zodResolver(standInSchema),
    defaultValues: { standInId: "", startsOn: todayInIndia(), endsOn: todayInIndia() },
  })
  const { errors, isSubmitting } = form.formState

  const submit = form.handleSubmit(async (values) => {
    try {
      await callApi(AddStandInDocument, { at, ...values })
      toast.success("Stand-in saved")
      form.reset()
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Stand-in</DialogTitle>
          <DialogDescription>
            On these days your colleague can decide requests for you. History shows both
            names.
          </DialogDescription>
        </DialogHeader>
        {current.data && current.data.myStandIns.length > 0 && (
          <DividedList>
            {current.data.myStandIns.map((entry) => (
              <Item key={entry.id} className="px-1 py-2.5">
                <ItemContent>
                  <ItemTitle>
                    {entry.isMine ? `${entry.standIn} for you` : `You for ${entry.away}`}
                  </ItemTitle>
                  <ItemDescription>
                    {formatDate(entry.startsOn)} to {formatDate(entry.endsOn)}
                  </ItemDescription>
                </ItemContent>
                {entry.isMine && (
                  <ItemActions>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={cancel.isPending}
                      onClick={() => cancel.mutate({ at, id: entry.id })}
                    >
                      Cancel
                    </Button>
                  </ItemActions>
                )}
              </Item>
            ))}
          </DividedList>
        )}
        <form noValidate onSubmit={submit} className="flex flex-col gap-5">
          <Controller
            control={form.control}
            name="standInId"
            render={({ field }) => (
              <Field data-invalid={!!errors.standInId}>
                <FieldLabel htmlFor="stand-in">Colleague</FieldLabel>
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger
                    id="stand-in"
                    className="w-full"
                    aria-invalid={!!errors.standInId}
                  >
                    <SelectValue placeholder="Choose a person" />
                  </SelectTrigger>
                  <SelectContent>
                    {colleagues.data?.colleagues.map((person) => (
                      <SelectItem key={person.id} value={person.id}>
                        {person.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError errors={[errors.standInId]} />
              </Field>
            )}
          />
          <div className="grid gap-5 sm:grid-cols-2">
            <TextField
              label="First day"
              type="date"
              registration={form.register("startsOn")}
              error={errors.startsOn}
            />
            <TextField
              label="Last day"
              type="date"
              registration={form.register("endsOn")}
              error={errors.endsOn}
            />
          </div>
          <FieldError errors={[errors.root]} />
          <DialogFooter>
            <SubmitButton size="default" pending={isSubmitting}>
              Save stand-in
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
