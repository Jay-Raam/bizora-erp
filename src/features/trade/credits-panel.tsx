"use client"

import { Button } from "@/components/ui/button"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ApplyCreditDocument, CreditsDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { formatDate } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import { DOCUMENT_KINDS, isNote } from "@/shared/trade/document-kinds"
import type { TradeDocument } from "./document-page"
import { PAYMENTS } from "./kinds"

/** Offers advances and notes of the same contact that nobody has used yet. */
export function CreditsPanel({ document }: { document: TradeDocument }) {
  const { settings, branches } = useWorkspace()
  const { at } = settings
  const { side, posts } = DOCUMENT_KINDS[document.kind]
  const open = document.total - document.settled
  const slug = branches.find((branch) => branch.id === document.branchId)?.slug
  const wanted =
    posts &&
    !isNote(document.kind) &&
    document.status === "open" &&
    open > 0 &&
    slug !== undefined &&
    settings.can(`${PAYMENTS[side].page}.add`, slug)
  const credits = useApi(
    CreditsDocument,
    { at, documentId: document.id },
    { enabled: wanted }
  )
  const apply = useChange(ApplyCreditDocument, "Used for this document")
  const list = credits.data?.credits ?? []
  if (!wanted || list.length === 0) return null

  return (
    <section className="rounded-xl bg-muted p-5">
      <h2 className="font-semibold tracking-tight">Money that can be used here</h2>
      <ul className="mt-2 flex flex-col divide-y">
        {list.map((credit) => {
          const amount = Math.min(credit.left, open)
          return (
            <li
              key={credit.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
            >
              <span>
                {credit.type === "payment" ? "Advance" : "Note"} {credit.number},{" "}
                {formatDate(credit.date)}, {formatMoney(credit.left)} left
              </span>
              <Button
                size="sm"
                variant="outline"
                className="bg-background"
                disabled={apply.isPending}
                onClick={() =>
                  apply.mutate({
                    at,
                    documentId: document.id,
                    type: credit.type,
                    creditId: credit.id,
                    amount,
                  })
                }
              >
                Use {formatMoney(amount)}
              </Button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
