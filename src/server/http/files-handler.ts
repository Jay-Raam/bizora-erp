import "server-only"
import { z } from "zod"
import { FILE_KINDS, LARGEST_FILE } from "@/shared/people/files"
import { check } from "../graphql/builder"
import { inWorkspace } from "../modules/access/workspace"
import { addFile, openFile } from "../modules/files/files.service"
import {
  answering,
  FILE_HEADERS,
  readUpload,
  refuseOtherSites,
  requireSession,
  saveAs,
} from "./file-requests"
import { readClient } from "./request"

/** Papers of employees. */

const uploadSchema = z.object({
  organisation: z.string().min(1).max(100),
  employeeId: z.uuid(),
  kind: z.enum(FILE_KINDS, "Choose what kind of file this is."),
  isShared: z.stringbool(),
  file: z.instanceof(File, { message: "Choose a file." }),
})

export async function handleUpload(request: Request): Promise<Response> {
  return answering(async () => {
    const { session, fields } = await readUpload(request, LARGEST_FILE)
    const { organisation, file, ...values } = check(uploadSchema, fields)
    const content = new Uint8Array(await file.arrayBuffer())
    const id = await inWorkspace(
      session,
      readClient(request.headers),
      { organisation },
      "employeeFile.add",
      (workspace) => addFile(workspace, { ...values, name: file.name }, content)
    )
    return Response.json({ id })
  })
}

export async function handleDownload(request: Request, id: string): Promise<Response> {
  return answering(async () => {
    refuseOtherSites(request)
    const session = await requireSession(request)
    const organisation = new URL(request.url).searchParams.get("organisation") ?? ""
    const file = await inWorkspace(
      session,
      readClient(request.headers),
      { organisation },
      "member",
      (workspace) => openFile(workspace, check(z.uuid(), id))
    )
    return new Response(new Uint8Array(file.content), {
      // Saved, never shown inside the app, where it could act as one of its pages.
      headers: {
        ...FILE_HEADERS,
        "Content-Type": file.type,
        "Content-Disposition": saveAs(file.name),
      },
    })
  })
}
