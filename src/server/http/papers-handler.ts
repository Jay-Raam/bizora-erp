import "server-only"
import { z } from "zod"
import { paperChoicesSchema } from "@/shared/documents/paper-choices"
import { paperEmailSchema } from "@/shared/documents/paper-sharing"
import type { Permission } from "@/shared/permissions"
import { ALL_DOCUMENT_KINDS } from "@/shared/trade/document-kinds"
import { AppError } from "../errors"
import { check } from "../graphql/builder"
import { takingTurns } from "../graphql/turns"
import { inWorkspace } from "../modules/access/workspace"
import {
  checkMaySend,
  drawPaper,
  emailPaper,
  preparePaper,
} from "../modules/branding/papers.service"
import { limitRate } from "../security/rate-limit"
import { answering, FILE_HEADERS, requireSession, saveAs } from "./file-requests"
import { checkSameSite, readBody, readClient } from "./request"

const askSchema = z.object({
  organisation: z.string().min(1).max(100),
  choices: paperChoicesSchema,
})

/** An invoice, order or bill as a PDF. */
export async function handlePaper(request: Request, id: string): Promise<Response> {
  return answering(async () => {
    checkSameSite(request.headers)
    const session = await requireSession(request)
    const body = new TextDecoder().decode(await readBody(request, 2_000))
    const { organisation, choices } = check(askSchema, parse(body))
    const { name, content } = await takingTurns(async () => {
      const paper = await inWorkspace(
        session,
        readClient(request.headers),
        { organisation },
        ALL_DOCUMENT_KINDS.map((kind): Permission => `${kind}.view`),
        (workspace) => preparePaper(workspace, check(z.uuid(), id), choices)
      )
      // After the database is free again, because drawing takes longer than reading.
      return drawPaper(paper)
    })
    return new Response(new Uint8Array(content), {
      headers: {
        ...FILE_HEADERS,
        "Content-Type": "application/pdf",
        "Content-Disposition": saveAs(name),
      },
    })
  })
}

const emailSchema = askSchema.extend({ email: paperEmailSchema })

/** The same paper, sent to the customer or vendor as an email. */
export async function handlePaperEmail(request: Request, id: string): Promise<Response> {
  return answering(async () => {
    checkSameSite(request.headers)
    const session = await requireSession(request)
    const body = new TextDecoder().decode(await readBody(request, 8_000))
    const { organisation, choices, email } = check(emailSchema, parse(body))
    const paperId = check(z.uuid(), id)
    const inside = <Value>(work: Parameters<typeof inWorkspace<Value>>[4]) =>
      inWorkspace(
        session,
        readClient(request.headers),
        { organisation },
        ALL_DOCUMENT_KINDS.map((kind): Permission => `${kind}.view`),
        work
      )
    await takingTurns(async () => {
      const paper = await inside(async (workspace) => {
        const found = await preparePaper(workspace, paperId, choices)
        checkMaySend(workspace, found)
        await limitRate("paperEmailOrg", workspace.access.organisation.id)
        return found
      })
      const pdf = await drawPaper(paper)
      await inside((workspace) => emailPaper(workspace, paper, pdf, email))
    })
    return Response.json({ sent: true })
  })
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new AppError("INVALID", "This request cannot be read.")
  }
}
