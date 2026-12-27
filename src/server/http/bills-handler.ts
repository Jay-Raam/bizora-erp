import "server-only"
import { z } from "zod"
import { LARGEST_FILE } from "@/shared/people/files"
import { check } from "../graphql/builder"
import { inWorkspace } from "../modules/access/workspace"
import { addBill, openBill } from "../modules/expenses/expenses.service"
import {
  answering,
  FILE_HEADERS,
  readUpload,
  refuseOtherSites,
  requireSession,
  saveAs,
} from "./file-requests"
import { readClient } from "./request"

/** The photo or PDF of the bill behind an expense. */

const uploadSchema = z.object({
  organisation: z.string().min(1).max(100),
  file: z.instanceof(File, { message: "Choose a file." }),
})

export async function handleBillUpload(request: Request, id: string): Promise<Response> {
  return answering(async () => {
    const { session, fields } = await readUpload(request, LARGEST_FILE)
    const { organisation, file } = check(uploadSchema, fields)
    const content = new Uint8Array(await file.arrayBuffer())
    await inWorkspace(
      session,
      readClient(request.headers),
      { organisation },
      "member",
      (workspace) => addBill(workspace, check(z.uuid(), id), file.name, content)
    )
    return Response.json({ added: true })
  })
}

export async function handleBill(request: Request, id: string): Promise<Response> {
  return answering(async () => {
    refuseOtherSites(request)
    const session = await requireSession(request)
    const organisation = new URL(request.url).searchParams.get("organisation") ?? ""
    const file = await inWorkspace(
      session,
      readClient(request.headers),
      { organisation },
      "member",
      (workspace) => openBill(workspace, check(z.uuid(), id))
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
