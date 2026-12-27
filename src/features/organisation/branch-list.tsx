"use client"

import { useState } from "react"
import { PlusIcon } from "lucide-react"
import { ConfirmButton } from "@/components/common/confirm-button"
import { Facts } from "@/components/common/facts"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SetBranchClosedDocument } from "@/graphql/generated/graphql"
import { useChange } from "@/lib/use-change"
import { stateName } from "@/shared/india"
import { BranchDialog } from "./branch-dialog"
import type { Branch } from "./use-profile"

export function BranchList({ branches }: { branches: Branch[] }) {
  const { canEverywhere } = useWorkspace()
  const [editing, setEditing] = useState<Branch | "new" | null>(null)
  const canEdit = canEverywhere("branch.edit")
  const canClose = canEverywhere("branch.delete")
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-prose text-sm text-muted-foreground">
          Each branch has its own GSTIN, document numbers and stock.
        </p>
        {canEverywhere("branch.add") && (
          <Button variant="outline" onClick={() => setEditing("new")}>
            <PlusIcon /> Add branch
          </Button>
        )}
      </div>
      <ul className="grid gap-4 md:grid-cols-2">
        {branches.map((branch) => (
          <li key={branch.id}>
            <Card className="h-full">
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2">
                  {branch.name}
                  {branch.headOffice && <Badge variant="secondary">Head office</Badge>}
                  {branch.closed && <Badge variant="outline">Closed</Badge>}
                </CardTitle>
                <CardDescription>
                  {branch.code}, {stateName(branch.stateCode)}
                  {branch.gstin ? `, GSTIN ${branch.gstin}` : ", no GSTIN"}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex-1">
                <Facts
                  className="sm:grid-cols-2"
                  facts={[
                    { label: "Address", value: branch.address },
                    { label: "Phone", value: branch.phone },
                    { label: "Person to ask for", value: branch.contact },
                  ]}
                />
              </CardContent>
              {(canEdit || (canClose && !branch.headOffice)) && (
                <CardFooter className="gap-1 py-2">
                  {canEdit && (
                    <Button variant="ghost" size="sm" onClick={() => setEditing(branch)}>
                      Edit
                    </Button>
                  )}
                  {canClose && !branch.headOffice && (
                    <CloseBranchButton branch={branch} />
                  )}
                </CardFooter>
              )}
            </Card>
          </li>
        ))}
      </ul>
      {editing && (
        <BranchDialog
          branch={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  )
}

function CloseBranchButton({ branch }: { branch: Branch }) {
  const { at } = useWorkspace().settings
  const change = useChange(
    SetBranchClosedDocument,
    branch.closed ? "Branch reopened" : "Branch closed"
  )
  const setClosed = (closed: boolean) => change.mutate({ at, id: branch.id, closed })

  if (branch.closed) {
    return (
      <Button
        variant="ghost"
        size="sm"
        disabled={change.isPending}
        onClick={() => setClosed(false)}
      >
        Reopen
      </Button>
    )
  }
  return (
    <ConfirmButton
      label="Close"
      title={`Close ${branch.name}?`}
      description="Its records stay, but nobody can work in it until it is opened again."
      confirmLabel="Close branch"
      disabled={change.isPending}
      onConfirm={() => setClosed(true)}
    />
  )
}
