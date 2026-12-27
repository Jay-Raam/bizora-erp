import type { PaperChoices } from "@/shared/documents/paper-choices"
import type { PaperEmailValues } from "@/shared/documents/paper-sharing"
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

/** Lets the server draw an invoice, order or bill, and gives the person the PDF. */
export async function savePaper(
  organisation: string,
  id: string,
  choices: PaperChoices
): Promise<void> {
  const response = await sendRequest(`/api/papers/${id}`, () =>
    JSON.stringify({ organisation, choices })
  )
  const name = /filename\*=UTF-8''([^;]+)/.exec(
    response.headers.get("content-disposition") ?? ""
  )
  saveBlob(name ? decodeURIComponent(name[1]) : "Paper.pdf", await response.blob())
}
