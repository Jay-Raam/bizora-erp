import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  DocumentSettingsDocument,
  type DocumentSettingsQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import type { ImageFacts, ImageKind } from "@/shared/documents/branding"

export type Settings = DocumentSettingsQuery["documentSettings"]

export function useDocumentSettings(enabled = true) {
  const { at } = useWorkspace().settings
  return useApi(DocumentSettingsDocument, { at }, { enabled })
}

export const pictureOf = (settings: Settings, kind: ImageKind): ImageFacts | undefined =>
  settings.images.find((image) => image.kind === kind)
