"use client"

import { useState } from "react"
import Link from "next/link"
import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import { DividedList } from "@/components/common/divided-list"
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
import { Item, ItemContent } from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AttendanceOpenPointsDocument,
  CloseAttendanceDocument,
  ReopenAttendanceDocument,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useRefresh } from "@/lib/use-change"
import { formatMonth } from "@/shared/dates"

type Props = { month: string; onClose: () => void }

/** Shows what is still open. The month can be closed when nothing is. */
export function CloseMonthDialog({ month, onClose }: Props) {
  const { settings, basePath } = useWorkspace()
  const { at } = settings
  const refresh = useRefresh()
  const query = useApi(AttendanceOpenPointsDocument, { at, month })
  const points = query.data?.attendanceOpenPoints
  const close = useMutation({
    mutationFn: () => callApi(CloseAttendanceDocument, { at, month }),
    onSuccess: async () => {
      toast.success(`${formatMonth(month)} is closed`)
      onClose()
      await refresh()
    },
  })
  const error = query.error ?? close.error
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Close {formatMonth(month)}</DialogTitle>
          <DialogDescription>
            For everyone in every branch. Afterwards check-ins, leave, holidays and
            corrections of this month cannot change, and payroll can use it.
          </DialogDescription>
        </DialogHeader>
        {query.isPending && <Skeleton className="h-20" />}
        {points && points.length > 0 && (
          <div>
            <p className="mb-2 text-sm font-medium">Still to do</p>
            <DividedList className="max-h-72 overflow-y-auto">
              {points.map((point, index) => (
                <Item key={index} className="px-1 py-2.5">
                  <ItemContent>
                    {point.employeeId ? (
                      <Link
                        href={`${basePath}/people/employees/${point.employeeId}?show=attendance`}
                        className="underline-offset-4 hover:underline"
                      >
                        {point.text}
                      </Link>
                    ) : (
                      point.text
                    )}
                  </ItemContent>
                </Item>
              ))}
            </DividedList>
          </div>
        )}
        {points?.length === 0 && (
          <p className="text-sm">
            Every check-out is there, and nothing waits for approval.
          </p>
        )}
        {error && <FieldError>{messageOf(error)}</FieldError>}
        <DialogFooter>
          <SubmitButton
            type="button"
            size="default"
            pending={close.isPending}
            disabled={points?.length !== 0 || close.isPending}
            onClick={() => close.mutate()}
          >
            Close month
          </SubmitButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ReopenMonthDialog({ month, onClose }: Props) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const [reason, setReason] = useState("")
  const reopen = useMutation({
    mutationFn: () => callApi(ReopenAttendanceDocument, { at, month, reason }),
    onSuccess: async () => {
      toast.success(`${formatMonth(month)} is open again`)
      onClose()
      await refresh()
    },
  })
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Open {formatMonth(month)} again</DialogTitle>
          <DialogDescription>
            Its numbers can change afterwards. The reason is kept in history.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault()
            reopen.mutate()
          }}
        >
          <Field data-invalid={reopen.isError}>
            <FieldLabel htmlFor="reason">Reason</FieldLabel>
            <Input
              id="reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            {reopen.isError && <FieldError>{messageOf(reopen.error)}</FieldError>}
          </Field>
          <DialogFooter>
            <SubmitButton size="default" pending={reopen.isPending}>
              Open month again
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
