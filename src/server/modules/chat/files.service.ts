import "server-only"
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm"
import { CHAT_SPACE } from "@/shared/chat/files"
import { relayFiles } from "@/shared/relay"
import { appDatabase } from "../../db/client"
import { chatFiles, chatMembers, chatMessages } from "../../db/schema"
import { AppError, notFound } from "../../errors"
import { logger } from "../../logger"
import { limitRate } from "../../security/rate-limit"
import { makeFileTicket } from "../../security/relay-ticket"
import { refuseDemo } from "../access/demo"
import type { Workspace } from "../access/workspace"
import { findChat, orgOf } from "./chat.service"

/**
 * Files lie on the relay, encrypted on the device that sent them. The server decides who may put
 * and get one, and hands out a ticket for exactly that. It never has the key.
 */

const addressOf = (id: string) => `${relayFiles()}/file/${id}`

export async function spaceUsed({ tx }: Workspace) {
  const { rows } = await tx.execute<{ used: string }>(sql`select chat_space() as used`)
  return Number(rows[0].used)
}

export async function startFile(workspace: Workspace, chatId: string, bytes: number) {
  const { tx, access } = workspace
  refuseDemo(access.user, "send files or voice notes")
  if (!relayFiles())
    throw new AppError("NOT_ALLOWED", "Files cannot be sent on this installation.")
  await limitRate("chatFile", access.user.id)
  await findChat(workspace, chatId)
  if ((await spaceUsed(workspace)) + bytes > CHAT_SPACE)
    throw new AppError(
      "CONFLICT",
      "The space for chat files is full. Delete messages with large files first."
    )
  const [{ id }] = await tx
    .insert(chatFiles)
    .values({ orgId: orgOf(workspace), chatId, uploadedBy: access.user.id, bytes })
    .returning({ id: chatFiles.id })
  return { id, address: addressOf(id), ticket: makeFileTicket("put", id, bytes) }
}

/** Ties the file to its message. Only the person who sent it, and only once. */
export async function keepWithMessage(
  { tx, access }: Workspace,
  chatId: string,
  fileId: string,
  messageId: string
) {
  const [kept] = await tx
    .update(chatFiles)
    .set({ messageId })
    .where(
      and(
        eq(chatFiles.id, fileId),
        eq(chatFiles.chatId, chatId),
        eq(chatFiles.uploadedBy, access.user.id),
        isNull(chatFiles.messageId),
        isNull(chatFiles.erasedAt)
      )
    )
    .returning({ id: chatFiles.id })
  if (!kept) throw notFound("The file")
}

/** PostgreSQL shows it to the people of the chat, and to the owner who opened the chat. */
export async function openFile({ tx, access }: Workspace, id: string) {
  const [file] = await tx
    .select({ id: chatFiles.id })
    .from(chatFiles)
    .innerJoin(chatMessages, eq(chatMessages.id, chatFiles.messageId))
    .leftJoin(
      chatMembers,
      and(
        eq(chatMembers.chatId, chatFiles.chatId),
        eq(chatMembers.userId, access.user.id)
      )
    )
    .where(
      and(
        eq(chatFiles.id, id),
        isNull(chatFiles.erasedAt),
        isNull(chatMessages.deletedAt),
        isNotNull(chatMessages.sealed),
        // Somebody who joined a group later does not get what was sent before.
        sql`(${chatMembers.joinedAt} is null or ${chatMessages.sentAt} >= ${chatMembers.joinedAt})`
      )
    )
  if (!file) throw notFound("The file")
  return { id, address: addressOf(id), ticket: makeFileTicket("get", id) }
}

/** Erases what belongs to no message any more: deleted ones, and uploads that never ended. */
export async function eraseLeftoverFiles(): Promise<void> {
  if (!relayFiles()) return
  const { rows } = await appDatabase().execute<{ id: string }>(
    sql`select id from chat_files_due()`
  )
  for (const { id } of rows) {
    const reply = await fetch(addressOf(id), {
      method: "DELETE",
      headers: { authorization: makeFileTicket("delete", id) },
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null)
    // Tried again next time.
    if (!reply?.ok) {
      logger.warn({ status: reply?.status }, "A chat file could not be erased")
      return
    }
    await appDatabase().execute(sql`select chat_file_erased(${id})`)
  }
}
