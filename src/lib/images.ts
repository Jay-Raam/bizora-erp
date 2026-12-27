import type { ImageKind } from "@/shared/documents/branding"
import { sendRequest, toForm } from "./send-form"

/** The version is part of the address, so that a new picture is seen at once. */
export const imageAddress = (organisation: string, kind: ImageKind, version: string) =>
  `/api/images/${kind}?organisation=${encodeURIComponent(organisation)}&version=${version}`

export async function uploadImage(values: {
  organisation: string
  kind: ImageKind
  file: File
}): Promise<void> {
  await sendRequest("/api/images", () => toForm(values))
}
