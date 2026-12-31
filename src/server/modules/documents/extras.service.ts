import "server-only"
import { and, asc, desc, eq } from "drizzle-orm"
import { MOST_DOCUMENT_FILES } from "@/shared/documents/reminders"
import { rightFor } from "@/shared/permissions"
import { findFileType, LARGEST_FILE, safeFileName } from "@/shared/people/files"
import type { DocumentKind } from "@/shared/trade/document-kinds"
import {
  contacts,
  documentComments,
  documentFiles,
  documents,
  paymentReminders,
  users,
} from "../../db/schema"
import { AppError, notAllowed, notFound } from "../../errors"
import { decryptBytes, encrypt } from "../../security/crypto"
import { refuseDemo } from "../access/demo"
import type { Workspace } from "../access/workspace"
import { recordHistory } from "../history/record"
import { nameOrLeft } from "../team/person-name"

/** What people keep with a document beside its figures: files, comments and reminders. */

const orgOf = ({ access }: Workspace) => access.organisation.id
const contextOf = (orgId: string, fileId: string) => `document-file:${orgId}:${fileId}`

/** The document, when the person may see its kind in its branch. */
export async function findReadable(workspace: Workspace, id: string) {
  const [found] = await workspace.tx
    .select({ document: documents, contact: contacts.name, email: contacts.email })
    .from(documents)
    .innerJoin(contacts, eq(contacts.id, documents.contactId))
    .where(and(eq(documents.orgId, orgOf(workspace)), eq(documents.id, id)))
  if (!found || !may(workspace, "view", found.document)) throw notFound("The document")
  return found
}
type Readable = Awaited<ReturnType<typeof findReadable>>

function may(
  { access }: Workspace,
  doing: "view" | "add" | "edit",
  { kind, branchId }: { kind: string; branchId: string }
) {
  const right = rightFor(kind as DocumentKind, doing)
  return right !== undefined && access.can(right, branchId)
}

const record = (
  workspace: Workspace,
  { document, contact }: Readable,
  action: string,
  file: string
) =>
  recordHistory(workspace, {
    action: `${document.kind}.${action}`,
    entityType: document.kind,
    entityId: document.id,
    label: [document.number, contact].filter(Boolean).join(", "),
    branchId: document.branchId,
    changes: [
      {
        field: "File",
        before: action === "fileRemoved" ? file : null,
        after: action === "fileRemoved" ? null : file,
      },
    ],
  })

export async function listExtras(workspace: Workspace, id: string) {
  const { tx, access } = workspace
  const { document } = await findReadable(workspace, id)
  const files = await tx
    .select({
      id: documentFiles.id,
      name: documentFiles.name,
      type: documentFiles.type,
      addedById: documentFiles.addedBy,
      addedBy: nameOrLeft,
      addedAt: documentFiles.addedAt,
    })
    .from(documentFiles)
    .leftJoin(users, eq(users.id, documentFiles.addedBy))
    .where(eq(documentFiles.documentId, id))
    .orderBy(asc(documentFiles.addedAt))
  const mayEdit = may(workspace, "edit", document)
  return {
    mayAddFiles: (mayEdit || may(workspace, "add", document)) && !access.user.demo,
    files: files.map((file) => ({
      ...file,
      mayRemove: (mayEdit || file.addedById === access.user.id) && !access.user.demo,
    })),
    comments: await tx
      .select({
        id: documentComments.id,
        text: documentComments.text,
        author: nameOrLeft,
        at: documentComments.createdAt,
      })
      .from(documentComments)
      .leftJoin(users, eq(users.id, documentComments.authorId))
      .where(eq(documentComments.documentId, id))
      .orderBy(desc(documentComments.id))
      .limit(100),
    reminders: await tx
      .select({
        id: paymentReminders.id,
        to: paymentReminders.sentTo,
        at: paymentReminders.sentAt,
        automatic: paymentReminders.automatic,
      })
      .from(paymentReminders)
      .where(eq(paymentReminders.documentId, id))
      .orderBy(desc(paymentReminders.id))
      .limit(50),
  }
}

export async function addComment(workspace: Workspace, id: string, text: string) {
  const { document } = await findReadable(workspace, id)
  await workspace.tx.insert(documentComments).values({
    orgId: orgOf(workspace),
    documentId: id,
    branchId: document.branchId,
    authorId: workspace.access.user.id,
    text,
  })
}

export async function addFile(
  workspace: Workspace,
  id: string,
  fileName: string,
  content: Uint8Array
) {
  const { tx, access } = workspace
  refuseDemo(access.user, "attach files")
  if (content.byteLength > LARGEST_FILE)
    throw new AppError("INVALID", "A file can have 4 MB at most.", "file")
  const type = findFileType(content)
  if (!type)
    throw new AppError("INVALID", "Only PDF, JPG and PNG files can be kept here.", "file")
  const found = await findReadable(workspace, id)
  const { document } = found
  if (!may(workspace, "add", document) && !may(workspace, "edit", document))
    throw notAllowed()
  // Held, so that two at once cannot both be the last one that fits.
  await tx
    .select({ id: documents.id })
    .from(documents)
    .where(eq(documents.id, id))
    .for("update")
  if (
    (await tx.$count(documentFiles, eq(documentFiles.documentId, id))) >=
    MOST_DOCUMENT_FILES
  )
    throw new AppError(
      "CONFLICT",
      `${MOST_DOCUMENT_FILES} files at most. Remove one first.`
    )
  const fileId = crypto.randomUUID()
  const name = safeFileName(fileName, type)
  await tx.insert(documentFiles).values({
    id: fileId,
    orgId: orgOf(workspace),
    documentId: id,
    branchId: document.branchId,
    name,
    type,
    bytes: content.byteLength,
    sealed: encrypt(content, contextOf(orgOf(workspace), fileId)),
    addedBy: access.user.id,
  })
  await record(workspace, found, "fileAdded", name)
}

async function findFile(workspace: Workspace, id: string, fileId: string) {
  const [file] = await workspace.tx
    .select()
    .from(documentFiles)
    .where(
      and(
        eq(documentFiles.orgId, orgOf(workspace)),
        eq(documentFiles.documentId, id),
        eq(documentFiles.id, fileId)
      )
    )
  if (!file) throw notFound("The file")
  return file
}

export async function openFile(workspace: Workspace, id: string, fileId: string) {
  await findReadable(workspace, id)
  const { name, type, sealed } = await findFile(workspace, id, fileId)
  return {
    name,
    type,
    content: decryptBytes(sealed, contextOf(orgOf(workspace), fileId)),
  }
}

export async function removeFile(workspace: Workspace, id: string, fileId: string) {
  const { tx, access } = workspace
  refuseDemo(access.user, "remove files")
  const found = await findReadable(workspace, id)
  const file = await findFile(workspace, id, fileId)
  if (file.addedBy !== access.user.id && !may(workspace, "edit", found.document))
    throw notAllowed()
  await tx.delete(documentFiles).where(eq(documentFiles.id, fileId))
  await record(workspace, found, "fileRemoved", file.name)
}
