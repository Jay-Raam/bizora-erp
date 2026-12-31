import "server-only"
import { z } from "zod"
import { LARGEST_FILE } from "@/shared/people/files"
import type { Permission } from "@/shared/permissions"
import { ALL_DOCUMENT_KINDS } from "@/shared/trade/document-kinds"
import { check } from "../graphql/builder"
import { inWorkspace } from "../modules/access/workspace"
import { addFile, openFile } from "../modules/documents/extras.service"
import {
  answering,
  FILE_HEADERS,
  readUpload,
  refuseOtherSites,
  requireSession,
  saveAs,
} from "./file-requests"
import { readClient } from "./request"

/** Photos and PDFs kept with an invoice, order or bill. */

const uploadSchema = z.object({
  organisation: z.string().min(1).max(100),
  file: z.instanceof(File, { message: "Choose a file." }),
})
const KINDS = ALL_DOCUMENT_KINDS.map((kind): Permission => `${kind}.view`)

export async function handleDocumentUpload(request: Request, id: string) {
  return answering(async () => {
    const { session, fields } = await readUpload(request, LARGEST_FILE)
    const { organisation, file } = check(uploadSchema, fields)
    const content = new Uint8Array(await file.arrayBuffer())
    await inWorkspace(
      session,
      readClient(request.headers),
      { organisation },
      KINDS,
      (workspace) => addFile(workspace, check(z.uuid(), id), file.name, content)
    )
    return Response.json({ added: true })
  })
}

export async function handleDocumentFile(request: Request, id: string) {
  return answering(async () => {
    refuseOtherSites(request)
    const session = await requireSession(request)
    const asked = new URL(request.url).searchParams
    const file = await inWorkspace(
      session,
      readClient(request.headers),
      { organisation: asked.get("organisation") ?? "" },
      KINDS,
      (workspace) =>
        openFile(workspace, check(z.uuid(), id), check(z.uuid(), asked.get("file")))
    )
    return new Response(new Uint8Array(file.content), {
      headers: {
        ...FILE_HEADERS,
        "Content-Type": file.type,
        "Content-Disposition": saveAs(file.name),
      },
    })
  })
}
