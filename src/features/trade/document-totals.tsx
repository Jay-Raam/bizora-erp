"use client"

import { useWatch } from "react-hook-form"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Separator } from "@/components/ui/separator"
import { useApprovalWhileTyping } from "@/features/approvals/record-approval"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ContactDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { addAmounts, lineAmounts, taxTreatment } from "@/shared/gst"
import { OUTSIDE_INDIA, stateName } from "@/shared/india"
import { formatMoney, parseQuantity, parseRupees } from "@/shared/money"
import {
  DOCUMENT_KINDS,
  movesGoods,
  type DocumentKind,
} from "@/shared/trade/document-kinds"
import type { DocumentFormInput } from "@/shared/trade/document.schema"
import { isApprovalKind } from "@/shared/approvals/approval.schema"
import { parsePercent } from "@/shared/typed-numbers"
import { useItemFacts } from "./use-item-facts"

/**
 * Totals while typing, with the same rules as the server, which works everything out again.
 * Kept apart from the form so that typing redraws only this.
 */
export function DocumentTotals({
  kind,
  pending,
  problem,
  onSaveDraft,
  change,
}: {
  kind: DocumentKind
  pending: boolean
  problem?: string
  onSaveDraft: () => void
  /** An issued order or bill is being changed. */
  change?: boolean
}) {
  const { side, label, posts } = DOCUMENT_KINDS[kind]
  const { treatment, taxable, cgst, sgst, igst, tax } = useTotals(kind)
  const total = treatment?.reverseCharge ? taxable : taxable + tax
  const branchId = useWatch<DocumentFormInput, "branchId">({ name: "branchId" })
  const tdsKind = useWatch<DocumentFormInput, "tdsKind">({ name: "tdsKind" })
  const levels = useApprovalWhileTyping(
    { kind: isApprovalKind(kind) ? kind : "bill", branchId, amount: total },
    isApprovalKind(kind) && !change
  )
  const taxes = treatment?.interState
    ? [{ label: "IGST", value: igst }]
    : [
        { label: "CGST", value: cgst },
        { label: "SGST", value: sgst },
      ]

  return (
    <aside
      className="flex flex-col gap-4 rounded-xl bg-muted p-5 xl:sticky xl:top-20"
      aria-label={`${label} total`}
    >
      <div>
        <p className="text-sm text-muted-foreground">
          {movesGoods(kind)
            ? "Worth"
            : side === "sales"
              ? "Customer pays"
              : "We pay the vendor"}
        </p>
        <p className="mt-1 text-3xl font-semibold tracking-tight">{formatMoney(total)}</p>
      </div>
      <dl className="grid gap-2 text-sm">
        {[{ label: "Before tax", value: taxable }, ...taxes].map((row) => (
          <div key={row.label} className="flex justify-between">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="font-medium">{formatMoney(row.value)}</dd>
          </div>
        ))}
      </dl>
      {treatment && (
        <p className="text-sm text-muted-foreground">{explain(side, treatment)}</p>
      )}
      {kind === "bill" && tdsKind !== "" && (
        <p className="text-sm">
          TDS comes off this once the bill is saved. The vendor then gets the rest.
        </p>
      )}
      <Separator />
      <p className="text-sm text-muted-foreground">
        {movesGoods(kind)
          ? kind === "deliveryChallan"
            ? "The goods leave your stock at once. The customer owes nothing until the invoice."
            : "The goods come into your stock at once. Nothing is owed until the bill."
          : !posts
            ? "This does not change your books or your stock."
            : change
              ? "New amounts correct the books and the stock at once, unless an approval rule covers them."
              : levels.length > 0
                ? "It goes into the books once it is approved."
                : "It goes into the books at once."}
      </p>
      {levels.length > 0 && (
        <p className="text-sm" role="status">
          Needs approval:{" "}
          <span className="font-medium">
            {levels.map((level) => level.label).join(", then ")}
          </span>
        </p>
      )}
      <FieldError>{problem}</FieldError>
      <div className="grid gap-2">
        <SubmitButton pending={pending}>
          {change
            ? "Save changes"
            : levels.length > 0
              ? "Send for approval"
              : `Issue ${label.toLowerCase()}`}
        </SubmitButton>
        {!change && (
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="bg-background"
            disabled={pending}
            onClick={onSaveDraft}
          >
            Save draft
          </Button>
        )}
      </div>
    </aside>
  )
}

function useTotals(kind: DocumentKind) {
  const { side } = DOCUMENT_KINDS[kind]
  const { settings, branches } = useWorkspace()
  const [lines, branchId, picked, placeOfSupply, reverseCharge] = useWatch<
    DocumentFormInput,
    ["lines", "branchId", "contact", "placeOfSupply", "reverseCharge"]
  >({ name: ["lines", "branchId", "contact", "placeOfSupply", "reverseCharge"] })
  const items = useItemFacts()
  const contact = useApi(
    ContactDocument,
    { at: settings.at, id: picked?.id ?? "" },
    { enabled: picked !== null }
  ).data?.contact
  const branch = branches.find((entry) => entry.id === branchId)
  const treatment =
    branch && contact
      ? taxTreatment({
          side,
          branch,
          contact: { stateCode: contact.stateCode, gstin: contact.gstin ?? null },
          placeOfSupply,
          reverseCharge,
        })
      : null
  const amounts = addAmounts(
    lines.map((line) => {
      const rate =
        line.type === "item" && line.item
          ? (items.get(line.item.id)?.gstRate ?? 0)
          : Number(line.gstRate)
      return lineAmounts(
        {
          quantity: parseQuantity(line.quantity) ?? 0,
          rate: parseRupees(line.rate) ?? 0,
          discount: parsePercent(line.discount) ?? 0,
          gstRate: treatment?.hasGst === false ? 0 : rate,
        },
        treatment?.interState ?? false
      )
    })
  )
  return { ...amounts, treatment }
}

function explain(
  side: "sales" | "purchases",
  treatment: ReturnType<typeof taxTreatment>
) {
  if (treatment.reverseCharge) return "Reverse charge: we owe this GST to the government."
  if (side === "sales" && treatment.placeOfSupply === OUTSIDE_INDIA)
    return "A sale abroad is billed without GST, under a letter of undertaking."
  if (!treatment.hasGst)
    return side === "sales"
      ? "This branch has no GSTIN, so it cannot charge GST."
      : "This vendor has no GSTIN, so there is no GST on the bill."
  const place = stateName(treatment.placeOfSupply)
  return treatment.interState
    ? `Goods go to another state (${place}), so IGST applies.`
    : `Everything stays within ${place}, so CGST and SGST apply.`
}
