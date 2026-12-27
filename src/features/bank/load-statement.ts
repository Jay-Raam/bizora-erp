import {
  LoadBankLinesDocument,
  type LoadBankLinesMutation,
} from "@/graphql/generated/graphql"
import { ApiError, callApi } from "@/lib/api"
import { LINES_AT_ONCE } from "@/shared/bank/bank.schema"
import { readStatementFile } from "@/shared/bank/statement-file"

const LARGEST_FILE = 10_000_000

/**
 * Reads a bank's file in the browser and sends its lines in parts. Returns how many were new.
 *
 * A part has to connect to the lines that are already there. When a file continues to an earlier
 * time, its last part connects first, so parts that do not connect yet are tried again after it.
 */
export async function loadStatement(
  at: { organisation: string },
  accountId: string,
  file: File
): Promise<number> {
  if (file.size > LARGEST_FILE)
    throw new Error("This file is too large. Download fewer days from the bank.")
  const lines = readStatementFile(await file.text())
  let parts = []
  for (let start = 0; start < lines.length; start += LINES_AT_ONCE)
    parts.push(lines.slice(start, start + LINES_AT_ONCE))

  let added = 0
  let statementId: string | null = null
  while (parts.length > 0) {
    const waiting = []
    let gap: ApiError | undefined
    for (const part of parts) {
      try {
        const reply: LoadBankLinesMutation = await callApi(LoadBankLinesDocument, {
          at,
          accountId,
          statementId,
          fileName: file.name,
          lines: part,
        })
        added += reply.loadBankLines.added
        statementId = reply.loadBankLines.statementId ?? null
      } catch (error) {
        if (!(error instanceof ApiError) || error.field !== "gap") throw error
        gap = error
        waiting.push(part)
      }
    }
    if (gap && waiting.length === parts.length) throw gap
    parts = waiting.reverse()
  }
  return added
}
