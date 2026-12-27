import type { FileKind } from "@/shared/people/files"
import { sendRequest, toForm } from "./send-form"

/** Where the browser saves a file from. The server checks the right again. */
export const fileAddress = (organisation: string, id: string) =>
  `/api/files/${id}?organisation=${encodeURIComponent(organisation)}`

export async function uploadEmployeeFile(values: {
  organisation: string
  employeeId: string
  kind: FileKind
  isShared: boolean
  file: File
}): Promise<void> {
  await sendRequest("/api/files", () =>
    toForm({ ...values, isShared: String(values.isShared) })
  )
}
