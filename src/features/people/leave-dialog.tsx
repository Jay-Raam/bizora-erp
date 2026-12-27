"use client"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { LeaveForm, type Balance } from "./leave-form"

export function LeaveDialog({
  balances,
  employee,
  onClose,
}: {
  balances: Balance[]
  /** Left out when somebody asks for their own leave. */
  employee?: { id: string; name: string }
  onClose: () => void
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {employee ? `Leave for ${employee.name}` : "Ask for leave"}
          </DialogTitle>
          <DialogDescription>
            Days off and holidays in between are not counted.
          </DialogDescription>
        </DialogHeader>
        <LeaveForm balances={balances} employee={employee} onDone={onClose} />
      </DialogContent>
    </Dialog>
  )
}
