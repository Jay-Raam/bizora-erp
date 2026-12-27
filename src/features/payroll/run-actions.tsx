"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { useMutation } from "@tanstack/react-query"
import { ChevronDownIcon } from "lucide-react"
import { toast } from "sonner"
import { ConfirmButton } from "@/components/common/confirm-button"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  DiscardPayRunDocument,
  MakePayFileDocument,
  RecalculatePayRunDocument,
  SubmitPayRunDocument,
  WithdrawPayRunDocument,
  type PayFileKind,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { download } from "@/lib/download"
import { useChange, useRefresh } from "@/lib/use-change"
import { formatMonth } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import { PayOutDialog } from "./pay-out-dialog"
import type { PayRun } from "./run-screen"

export function RunActions({ run }: { run: PayRun }) {
  if (run.status === "draft") return <DraftActions run={run} />
  if (run.status === "approval") return <Withdraw run={run} />
  return <FinishedActions run={run} />
}

function DraftActions({ run }: { run: PayRun }) {
  const { settings, basePath } = useWorkspace()
  const variables = { at: settings.at, id: run.id }
  const router = useRouter()
  const refresh = useRefresh()
  const again = useChange(RecalculatePayRunDocument, "Calculated again")
  const discard = useChange(DiscardPayRunDocument, "Payroll discarded")
  const submit = useMutation({
    mutationFn: () => callApi(SubmitPayRunDocument, variables),
    onSuccess: async ({ submitPayRun: status }) => {
      toast.success(status === "approval" ? "Sent to be approved" : "Payroll finished")
      await refresh()
    },
    onError: (error) => toast.error(messageOf(error)),
  })
  const isBusy = again.isPending || discard.isPending || submit.isPending
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ConfirmButton
        size="default"
        label="Discard"
        title={`Discard the payroll of ${formatMonth(run.month)}?`}
        description="Nothing was posted yet. You can calculate the month again at any time."
        confirmLabel="Discard payroll"
        disabled={isBusy}
        onConfirm={() =>
          discard.mutate(variables, {
            onSuccess: () => router.push(`${basePath}/people/payroll`),
          })
        }
      />
      <Button variant="outline" disabled={isBusy} onClick={() => again.mutate(variables)}>
        Calculate again
      </Button>
      <ConfirmButton
        variant="default"
        size="default"
        label="Finish payroll"
        title={`Finish the payroll of ${formatMonth(run.month)}?`}
        description={`${formatMoney(run.net)} for ${run.people} people. It goes to approval when a rule asks for one. Then it is posted to the books, everyone gets their payslip, and it can never be changed again.`}
        confirmLabel="Finish payroll"
        disabled={isBusy}
        onConfirm={() => submit.mutate()}
      />
    </div>
  )
}

function Withdraw({ run }: { run: PayRun }) {
  const { at } = useWorkspace().settings
  const withdraw = useChange(WithdrawPayRunDocument, "Payroll taken back")
  return (
    <Button
      variant="outline"
      disabled={withdraw.isPending}
      onClick={() => withdraw.mutate({ at, id: run.id })}
    >
      Take back from approval
    </Button>
  )
}

const FILES: { kind: PayFileKind; label: string }[] = [
  { kind: "bank", label: "For the bank" },
  { kind: "pf", label: "For the PF portal" },
  { kind: "esi", label: "For the ESI portal" },
]

function FinishedActions({ run }: { run: PayRun }) {
  const { at } = useWorkspace().settings
  const [paying, setPaying] = useState(false)
  const file = useMutation({
    mutationFn: (kind: PayFileKind) =>
      callApi(MakePayFileDocument, { at, runId: run.id, kind }),
    onSuccess: ({ makePayFile: made }) => {
      if (made.people > 0)
        download(
          made.name,
          made.content,
          made.name.endsWith(".txt") ? "text/plain" : "text/csv"
        )
      if (made.missing.length > 0)
        toast.warning("Not in the file, because a number is missing", {
          description: made.missing.join(", "),
          duration: 15_000,
        })
      else if (made.people === 0) toast.info("There is nobody for this file")
    },
    onError: (error) => toast.error(messageOf(error)),
  })
  return (
    <div className="flex flex-wrap items-center gap-2">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" disabled={file.isPending}>
            Files <ChevronDownIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          {FILES.filter(
            ({ kind }) => kind === "bank" || (kind === "pf" ? run.pf > 0 : run.esi > 0)
          ).map(({ kind, label }) => (
            <DropdownMenuItem key={kind} onSelect={() => file.mutate(kind)}>
              {label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {run.unpaid > 0 && <Button onClick={() => setPaying(true)}>Record payment</Button>}
      {paying && <PayOutDialog run={run} onClose={() => setPaying(false)} />}
    </div>
  )
}
