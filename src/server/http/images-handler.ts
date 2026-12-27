import "server-only"
import { z } from "zod"
import { IMAGE_KINDS, LARGEST_IMAGE } from "@/shared/documents/branding"
import { AppError } from "../errors"
import { check } from "../graphql/builder"
import { inWorkspace } from "../modules/access/workspace"
import { openImage, saveImage } from "../modules/branding/images.service"
import {
  answering,
  FILE_HEADERS,
  readUpload,
  refuseOtherSites,
  requireSession,
} from "./file-requests"
import { readClient } from "./request"

/** Logos and the signature of a company. */

const kindSchema = z.enum(IMAGE_KINDS)
const uploadSchema = z.object({
  organisation: z.string().min(1).max(100),
  kind: kindSchema,
  file: z.instanceof(File, { message: "Choose a picture." }),
})

export async function handleImageUpload(request: Request): Promise<Response> {
  return answering(async () => {
    const { session, fields } = await readUpload(request, LARGEST_IMAGE)
    const { organisation, kind, file } = check(uploadSchema, fields)
    const content = new Uint8Array(await file.arrayBuffer())
    const version = await inWorkspace(
      session,
      readClient(request.headers),
      { organisation },
      "papers.edit",
      (workspace) => saveImage(workspace, kind, content)
    )
    return Response.json({ version })
  })
}

export async function handleImage(request: Request, kind: string): Promise<Response> {
  return answering(async () => {
    refuseOtherSites(request)
    const session = await requireSession(request, "requestUser")
    const known = kindSchema.safeParse(kind)
    if (!known.success) throw new AppError("NOT_FOUND", "The picture was not found.")
    const { searchParams } = new URL(request.url)
    const image = await inWorkspace(
      session,
      readClient(request.headers),
      { organisation: searchParams.get("organisation") ?? "" },
      known.data === "signature" ? "papers.edit" : "member",
      (workspace) => openImage(workspace, known.data)
    )
    // The address holds the version, so this person's browser may keep a logo. Never a signature.
    const mayKeep =
      known.data !== "signature" && searchParams.get("version") === image.version
    return new Response(new Uint8Array(image.content), {
      headers: {
        ...FILE_HEADERS,
        "Content-Type": "image/png",
        ...(mayKeep && { "Cache-Control": "private, max-age=2592000, immutable" }),
      },
    })
  })
}
