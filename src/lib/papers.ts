import type { PaperChoices } from "@/shared/documents/paper-choices"
import type { PaperEmailValues } from "@/shared/documents/paper-sharing"
import type { LabelValues } from "@/shared/trade/barcode"
import { saveBlob } from "./download"
import { sendRequest } from "./send-form"

/** Lets the server draw the paper and email it. */
export async function emailPaper(
  organisation: string,
  id: string,
  choices: PaperChoices,
  email: PaperEmailValues
): Promise<void> {
  await sendRequest(`/api/papers/${id}/email`, () =>
    JSON.stringify({ organisation, choices, email })
  )
}

type Statement = {
  at: { organisation: string; branch: string | null }
  contactId: string
  from: string
  to: string
}
const askForStatement = ({ at, ...asked }: Statement, email?: PaperEmailValues) =>
  sendRequest("/api/statements", () => JSON.stringify({ ...at, ...asked, email }))

/** Lets the server draw the statement of a customer and email it. */
export async function emailStatement(asked: Statement, email: PaperEmailValues) {
  await askForStatement(asked, email)
}
export const saveStatement = async (asked: Statement) =>
  saveAnswer(await askForStatement(asked), "Statement.pdf")

/** Lets the server draw an invoice, order or bill, and gives the person the PDF. */
export async function savePaper(
  organisation: string,
  id: string,
  choices: PaperChoices
): Promise<void> {
  const response = await sendRequest(`/api/papers/${id}`, () =>
    JSON.stringify({ organisation, choices })
  )
  await saveAnswer(response, "Paper.pdf")
}

/** Barcode labels of one item, as a PDF to print. */
export const saveLabels = async (asked: LabelValues) =>
  saveAnswer(await sendRequest("/api/labels", () => JSON.stringify(asked)), "Labels.pdf")

async function saveAnswer(response: Response, usualName: string) {
  const name = /filename\*=UTF-8''([^;]+)/.exec(
    response.headers.get("content-disposition") ?? ""
  )
  saveBlob(name ? decodeURIComponent(name[1]) : usualName, await response.blob())
}
