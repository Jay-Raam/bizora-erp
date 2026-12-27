"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import { SubmitButton } from "@/components/common/submit-button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Choice } from "@/features/settings/choice"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { AssignShiftDocument, PeopleSetupDocument } from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useRefresh } from "@/lib/use-change"
import { todayInIndia } from "@/shared/dates"
import { formatClock } from "@/shared/people/clock"

export function AssignShiftDialog({
  employee,
  onClose,
}: {
  employee: { id: string; name: string }
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const setup = useApi(PeopleSetupDocument, { at })
  const [shiftId, setShiftId] = useState("")
  const [startsOn, setStartsOn] = useState(todayInIndia())
  const save = useMutation({
    mutationFn: () =>
      callApi(AssignShiftDocument, { at, employeeId: employee.id, shiftId, startsOn }),
    onSuccess: async () => {
      toast.success("Working time changed")
      onClose()
      await refresh()
    },
  })
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Working time of {employee.name}</DialogTitle>
          <DialogDescription>
            It holds from the chosen day on. The day may lie ahead.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault()
            save.mutate()
          }}
        >
          <Field>
            <FieldLabel>Working time</FieldLabel>
            <Choice
              label="Working time"
              value={shiftId}
              onChange={setShiftId}
              options={(setup.data?.peopleSetup.shifts ?? []).map((shift) => ({
                value: shift.id,
                label: `${shift.name}, ${formatClock(shift.startsAt)} to ${formatClock(shift.endsAt)}`,
              }))}
            />
          </Field>
          <Field data-invalid={save.isError}>
            <FieldLabel htmlFor="startsOn">From</FieldLabel>
            <Input
              id="startsOn"
              type="date"
              value={startsOn}
              onChange={(event) => setStartsOn(event.target.value)}
            />
            {save.isError && <FieldError>{messageOf(save.error)}</FieldError>}
          </Field>
          <DialogFooter>
            <SubmitButton
              size="default"
              pending={save.isPending}
              disabled={!shiftId || !startsOn || save.isPending}
            >
              Change working time
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
