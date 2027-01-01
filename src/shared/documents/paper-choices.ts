import { z } from "zod"
import { isNote, movesGoods, type DocumentKind } from "../trade/document-kinds"

/** What a person decides each time they take a paper out. */
export const paperChoicesSchema = z.object({
  dueDate: z.boolean(),
  payment: z.boolean(),
  signature: z.boolean(),
  color: z.boolean(),
})
export type PaperChoices = z.infer<typeof paperChoicesSchema>

/** Only what makes sense on this kind of paper is asked. */
export const choicesFor = (kind: DocumentKind) => ({
  dueDate: !isNote(kind) && !movesGoods(kind),
  /** Others pay us only for these. */
  payment: kind === "invoice" || kind === "quote" || kind === "salesOrder",
  dueDateLabel:
    kind === "quote"
      ? "Valid until"
      : kind === "salesOrder"
        ? "Deliver by"
        : kind === "purchaseOrder"
          ? "Needed by"
          : "Due date",
})
