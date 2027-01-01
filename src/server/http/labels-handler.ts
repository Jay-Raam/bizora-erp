import "server-only"
import { labelsSchema } from "@/shared/trade/barcode"
import { check } from "../graphql/builder"
import { takingTurns } from "../graphql/turns"
import { inWorkspace } from "../modules/access/workspace"
import { drawLabels, prepareLabel } from "../modules/items/labels.service"
import {
  answering,
  FILE_HEADERS,
  readJson,
  requireSession,
  saveAs,
} from "./file-requests"
import { checkSameSite, readBody, readClient } from "./request"

/** Barcode labels of one item, to print. */
export async function handleLabels(request: Request): Promise<Response> {
  return answering(async () => {
    checkSameSite(request.headers)
    const session = await requireSession(request)
    const body = new TextDecoder().decode(await readBody(request, 2_000))
    const { organisation, branch, ...asked } = check(labelsSchema, readJson(body))
    return takingTurns(async () => {
      const prepared = await inWorkspace(
        session,
        readClient(request.headers),
        { organisation, branch },
        ["item.view"],
        (workspace) => prepareLabel(workspace, asked)
      )
      // After the database is free again, because drawing takes longer than reading.
      const pdf = await drawLabels(prepared, asked)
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
