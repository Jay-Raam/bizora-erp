"use no memo"
import "server-only"
import sharp from "sharp"
import type { PaperChoices } from "@/shared/documents/paper-choices"
import type { PaperEmailValues } from "@/shared/documents/paper-sharing"
import { formatMoney } from "@/shared/money"
import { DOCUMENT_KINDS, type DocumentKind } from "@/shared/trade/document-kinds"
import { AppError, notAllowed } from "../../errors"
import { renderPdf } from "../../pdf/render"
import { titleOf, TradeDocumentPage, type TradePaper } from "../../pdf/trade-document"
import { refuseDemo } from "../access/demo"
import type { Workspace } from "../access/workspace"
import { getDocument } from "../documents/document-list.service"
import { findEinvoice } from "../einvoice/einvoice.service"
import { recordHistory } from "../history/record"
import { queueCompanyEmails } from "../mail/company-email"
import { findImage, type Picture } from "./images.service"
import { getSettings, termsFor } from "./settings.service"

/** Reads everything that goes on the paper, and checks who may sign. Drawing it comes later. */
export async function preparePaper(
  workspace: Workspace,
  id: string,
  choices: PaperChoices
): Promise<TradePaper> {
  const document = await getDocument(workspace, id)
  const { seller, buyer, number } = document
  if (!seller || !buyer || !number)
    throw new AppError("CONFLICT", "Issue it first. A draft has no number yet.")
  const kind = document.kind as DocumentKind
  const pictures = {
    logo:
      (await findImage(workspace, "wideLogo")) ?? (await findImage(workspace, "logo")),
    top: await findImage(workspace, "letterheadTop"),
    bottom: await findImage(workspace, "letterheadBottom"),
    signature: choices.signature ? await signatureFor(workspace, document) : null,
  }
  return {
    // Issued before terms were kept with the document: those of today are the best answer.
    document: {
      ...document,
      seller,
      buyer,
      terms: document.terms ?? (await termsFor(workspace, kind)),
    },
    settings: await getSettings(workspace),
    einvoice: await findEinvoice(workspace, id),
    pictures: Object.fromEntries(
      await Promise.all(
        Object.entries(pictures)
          .filter((entry): entry is [string, Picture] => entry[1] !== null)
          .map(async ([name, picture]) => [
            name,
            choices.color ? picture : await withoutColor(picture),
          ])
      )
    ),
    choices,
  }
}

async function signatureFor(
  workspace: Workspace,
  document: Awaited<ReturnType<typeof getDocument>>
): Promise<Picture> {
  if (!workspace.access.can("signature.add", document.branchId)) throw notAllowed()
  if (document.status === "cancelled")
    throw new AppError("CONFLICT", "A cancelled paper is not signed.")
  const signature = await findImage(workspace, "signature")
  if (!signature)
    throw new AppError("CONFLICT", "There is no signature yet. Upload it first.")
  await recordHistory(workspace, {
    action: `${document.kind}.signed`,
    entityType: document.kind,
    entityId: document.id,
    label: `${document.number}, ${document.contact}`,
    branchId: document.branchId,
  })
  return signature
}

const withoutColor = async (picture: Picture): Promise<Picture> => ({
  ...picture,
  content: await sharp(picture.content).grayscale().png().toBuffer(),
})

/** Only somebody who may write such a paper may send it in the company's name. */
export function checkMaySend(workspace: Workspace, { document }: TradePaper) {
  const kind = document.kind as DocumentKind
  if (!workspace.access.can(`${kind}.add`, document.branchId)) throw notAllowed()
  refuseDemo(workspace.access.user, "send emails")
  // A bill is our copy of the vendor's own paper.
  if (kind === "bill")
    throw new AppError("CONFLICT", "A bill came from the vendor. It is not sent back.")
  if (document.status !== "open" && document.status !== "closed")
    throw new AppError("CONFLICT", "Only an issued paper is sent.")
}

/** Puts the email with the PDF into the queue of emails that are waiting. */
export async function emailPaper(
  workspace: Workspace,
  paper: TradePaper,
  pdf: Awaited<ReturnType<typeof drawPaper>>,
  { to, message }: PaperEmailValues
) {
  // Asked again, because drawing took a moment.
  checkMaySend(workspace, paper)
  const { document } = paper
  const { access } = workspace
  await queueCompanyEmails(workspace, [
    {
      kind: "paper",
      to,
      organisation: access.organisation.name,
      what: DOCUMENT_KINDS[document.kind as DocumentKind].label,
      number: document.number!,
      amount: formatMoney(document.total),
      message,
      replyTo: access.user.email,
      file: { name: pdf.name, content: pdf.content.toString("base64") },
    },
  ])
  await recordHistory(workspace, {
    action: `${document.kind}.emailed`,
    entityType: document.kind,
    entityId: document.id,
    label: `${document.number}, to ${to}`,
    branchId: document.branchId,
  })
}

export async function drawPaper(paper: TradePaper) {
  const { document } = paper
  const { label } = DOCUMENT_KINDS[document.kind as DocumentKind]
  return {
    name: `${label} ${document.number!.replaceAll("/", "-")}.pdf`,
    content: await renderPdf(
      {
        title: `${titleOf(document)} ${document.number}`,
        author: (document.kind === "bill" ? document.buyer : document.seller).name,
      },
      <TradeDocumentPage {...paper} />
    ),
  }
}
