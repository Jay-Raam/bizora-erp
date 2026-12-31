import "server-only"
import { z } from "zod"
import { LARGEST_IMAGE } from "@/shared/documents/branding"
import { check } from "../graphql/builder"
import { inWorkspace } from "../modules/access/workspace"
import { openPhoto, savePhoto } from "../modules/chat/profiles.service"
import {
  answering,
  FILE_HEADERS,
  readUpload,
  refuseOtherSites,
  requireSession,
} from "./file-requests"
import { readClient } from "./request"

/** The photo that people show in the chat. */

const uploadSchema = z.object({
  organisation: z.string().min(1).max(100),
  file: z.instanceof(File, { message: "Choose a picture." }),
})

export async function handlePhotoUpload(request: Request): Promise<Response> {
  return answering(async () => {
    const { session, fields } = await readUpload(request, LARGEST_IMAGE)
    const { organisation, file } = check(uploadSchema, fields)
    const content = new Uint8Array(await file.arrayBuffer())
    await inWorkspace(
      session,
      readClient(request.headers),
      { organisation },
      "member",
      (workspace) => savePhoto(workspace, content)
    )
    return Response.json({ saved: true })
  })
}

export async function handlePhoto(request: Request): Promise<Response> {
  return answering(async () => {
    refuseOtherSites(request)
    const session = await requireSession(request, "requestUser")
    const asked = new URL(request.url).searchParams
    const { content, version } = await inWorkspace(
      session,
      readClient(request.headers),
      { organisation: asked.get("organisation") ?? "" },
      "member",
      (workspace) => openPhoto(workspace, check(z.uuid(), asked.get("person")))
    )
    return new Response(new Uint8Array(content), {
      headers: {
        ...FILE_HEADERS,
        "Content-Type": "image/jpeg",
        // A new photo has a new address, so this one may stay in the browser of this person.
        ...(asked.get("version") === version && {
          "Cache-Control": "private, max-age=2592000, immutable",
        }),
      },
    })
  })
}
