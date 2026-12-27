"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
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
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AskForCorrectionDocument,
  CorrectAttendanceDocument,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useRefresh } from "@/lib/use-change"
import { formatDate } from "@/shared/dates"
import {
  clockOf,
  formatClock,
  formatLength,
  parseClock,
  toClock,
} from "@/shared/people/clock"
import { DAY_KINDS } from "@/shared/people/day"
import type { Day } from "./month-calendar"

/** One day with its times. Without an employee it is one's own, and the manager decides. */
export function DayDialog({
  day,
  name,
  employeeId,
  mayCorrect,
  onClose,
}: {
  day: Day
  name?: string
  employeeId?: string
  mayCorrect: boolean
  onClose: () => void
}) {
  const [correcting, setCorrecting] = useState(day.kind === "missing" && mayCorrect)
  const facts = [
    day.cameAt && `Came at ${formatClock(clockOf(day.cameAt))}`,
    day.leftAt && `left at ${formatClock(clockOf(day.leftAt))}`,
    day.workedMinutes > 0 && `worked ${formatLength(day.workedMinutes)}`,
    day.lateMinutes > 0 && `${formatLength(day.lateMinutes)} late`,
    day.overtimeMinutes > 0 && `${formatLength(day.overtimeMinutes)} overtime`,
  ].filter(Boolean)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {[name, formatDate(day.date)].filter(Boolean).join(", ")}
          </DialogTitle>
          <DialogDescription>
            {DAY_KINDS[day.kind]}.{" "}
            {facts.length > 0 ? `${facts.join(", ")}.` : "No check-in on this day."}
          </DialogDescription>
        </DialogHeader>
        {correcting ? (
          <CorrectionForm day={day} employeeId={employeeId} onClose={onClose} />
        ) : (
          mayCorrect && (
            <DialogFooter>
              <Button variant="outline" onClick={() => setCorrecting(true)}>
                Correct this day
              </Button>
            </DialogFooter>
          )
        )}
      </DialogContent>
    </Dialog>
  )
}

function CorrectionForm({
  day,
  employeeId,
  onClose,
}: {
  day: Day
  employeeId?: string
  onClose: () => void
}) {
  const { settings } = useWorkspace()
  const { at } = settings
  const refresh = useRefresh()
  const [came, setCame] = useState(day.cameAt ? toClock(clockOf(day.cameAt)) : "09:30")
  const [left, setLeft] = useState(day.leftAt ? toClock(clockOf(day.leftAt)) : "18:30")
  const [wasAway, setWasAway] = useState(false)
  const [reason, setReason] = useState("")
  const save = useMutation({
    mutationFn: async () => {
      const values = {
        date: day.date,
        cameAt: wasAway ? null : parseClock(came),
        leftAt: wasAway ? null : parseClock(left),
        reason,
      }
      if (employeeId)
        return (await callApi(CorrectAttendanceDocument, { at, employeeId, values }))
          .correctAttendance
      return (await callApi(AskForCorrectionDocument, { at, values })).askForCorrection
    },
    onSuccess: async (status) => {
      toast.success(status === "approval" ? "Sent to be approved" : "Day corrected")
      onClose()
      await refresh()
    },
  })
  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        save.mutate()
      }}
    >
      {!wasAway && (
        <div className="grid grid-cols-2 gap-4">
          <Field>
            <FieldLabel htmlFor="came">Came</FieldLabel>
            <Input
              id="came"
              type="time"
              value={came}
              onChange={(event) => setCame(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="left">Left</FieldLabel>
            <Input
              id="left"
              type="time"
              value={left}
              onChange={(event) => setLeft(event.target.value)}
            />
          </Field>
        </div>
      )}
      <Field orientation="horizontal">
        <Checkbox
          id="away"
          checked={wasAway}
          onCheckedChange={(checked) => setWasAway(checked === true)}
        />
        <FieldLabel htmlFor="away" className="font-normal">
          Was not there on this day
        </FieldLabel>
      </Field>
      <Field data-invalid={save.isError}>
        <FieldLabel htmlFor="why">Reason</FieldLabel>
        <Input
          id="why"
          placeholder="Forgot to check out"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
        {save.isError && <FieldError>{messageOf(save.error)}</FieldError>}
      </Field>
      <DialogFooter>
        <SubmitButton size="default" pending={save.isPending}>
          {employeeId ? "Correct day" : "Ask for correction"}
        </SubmitButton>
      </DialogFooter>
    </form>
  )
}
