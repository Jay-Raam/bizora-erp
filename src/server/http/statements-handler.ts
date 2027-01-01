import "server-only"
import { z } from "zod"
import { paperEmailSchema } from "@/shared/documents/paper-sharing"
import { check } from "../graphql/builder"
import { takingTurns } from "../graphql/turns"
import { inWorkspace } from "../modules/access/workspace"
import {
  checkMaySendStatement,
  drawStatement,
  emailStatement,
  prepareStatement,
} from "../modules/branding/statements.service"
import { limitRate } from "../security/rate-limit"
import {
  answering,
  FILE_HEADERS,
  readJson,
  requireSession,
  saveAs,
} from "./file-requests"
import { checkSameSite, readBody, readClient } from "./request"

const askSchema = z.object({
  organisation: z.string().min(1).max(100),
  branch: z.string().min(1).max(100).nullable(),
  contactId: z.uuid(),
  from: z.iso.date(),
  to: z.iso.date(),
  /** Left out to get the PDF instead. */
  email: paperEmailSchema.optional(),
})

/** What a customer bought, paid and still owes: as a PDF, or sent to them by email. */
export async function handleStatement(request: Request): Promise<Response> {
  return answering(async () => {
    checkSameSite(request.headers)
    const session = await requireSession(request)
    const body = new TextDecoder().decode(await readBody(request, 8_000))
    const { organisation, branch, email, ...asked } = check(askSchema, readJson(body))
    const inside = <Value>(work: Parameters<typeof inWorkspace<Value>>[4]) =>
      inWorkspace(
        session,
        readClient(request.headers),
        { organisation, branch },
        ["export.view"],
        work
      )
    return takingTurns(async () => {
      const paper = await inside(async (workspace) => {
        if (email) {
          checkMaySendStatement(workspace)
          await limitRate("paperEmailOrg", workspace.access.organisation.id)
        }
        return prepareStatement(workspace, asked)
      })
      // After the database is free again, because drawing takes longer than reading.
      const pdf = await drawStatement(paper)
      if (email) {
        await inside((workspace) =>
          emailStatement(workspace, asked.contactId, paper, pdf, email)
        )
        return Response.json({ sent: true })
      }
      return new Response(new Uint8Array(pdf.content), {
        headers: {
          ...FILE_HEADERS,
          "Content-Type": "application/pdf",
          "Content-Disposition": saveAs(pdf.name),
        },
      })
    })
  })
}
