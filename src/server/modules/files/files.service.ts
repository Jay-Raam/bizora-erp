import "server-only"
import { and, desc, eq, sql } from "drizzle-orm"
import {
  FILE_KIND_LABELS,
  findFileType,
  LARGEST_FILE,
  MOST_FILES,
  safeFileName,
  type FileKind,
} from "@/shared/people/files"
import { employeeFileContents, employeeFiles, employees, users } from "../../db/schema"
import { AppError, notAllowed, notFound } from "../../errors"
import { decryptBytes, encrypt } from "../../security/crypto"
import { narrowTo, type Workspace } from "../access/workspace"
import { findMe, lockEmployee } from "../employees/employees.service"
import { recordHistory } from "../history/record"
import { nameOrLeft } from "../team/person-name"

/** Ties the contents to their record, so they cannot be moved to another one and read there. */
const contextOf = (organisationId: string, fileId: string) =>
  `employee-file:${organisationId}:${fileId}`

/** The door to files. PostgreSQL shows them only after this, and only in branches with the right. */
async function openFiles(
  workspace: Workspace,
  right: "employeeFile.view" | "employeeFile.add" | "employeeFile.delete"
): Promise<Workspace> {
  const narrowed = await narrowTo(workspace, right)
  await narrowed.tx.execute(sql`select set_config('app.files', 'on', true)`)
  return narrowed
}

type Named = { id: string; name: string; code: string; branchId: string }

const record = (
  workspace: Workspace,
  employee: Named,
  what: "fileAdded" | "fileOpened" | "fileRemoved",
  file: { kind: FileKind; name: string }
) =>
  recordHistory(workspace, {
    action: `employee.${what}`,
    entityType: "employee",
    entityId: employee.id,
    label: `${employee.name} (${employee.code})`,
    branchId: employee.branchId,
    changes: [
      {
        field: FILE_KIND_LABELS[file.kind],
        before: what === "fileRemoved" ? file.name : null,
        after: what === "fileRemoved" ? null : file.name,
      },
    ],
  })

export type EmployeeFile = Awaited<ReturnType<typeof listOf>>[number]

const listOf = ({ tx, access }: Workspace, employeeId: string) =>
  tx
    .select({
      id: employeeFiles.id,
      kind: employeeFiles.kind,
      name: employeeFiles.name,
      bytes: employeeFiles.bytes,
      isShared: employeeFiles.isShared,
      addedBy: nameOrLeft,
      addedAt: employeeFiles.addedAt,
    })
    .from(employeeFiles)
    .leftJoin(users, eq(users.id, employeeFiles.addedBy))
    .where(
      and(
        eq(employeeFiles.orgId, access.organisation.id),
        eq(employeeFiles.employeeId, employeeId)
      )
    )
    .orderBy(desc(employeeFiles.addedAt))
    .limit(MOST_FILES)

export async function listFiles(workspace: Workspace, employeeId: string) {
  return listOf(await openFiles(workspace, "employeeFile.view"), employeeId)
}

/** What HR shares with the person who is signed in. */
export async function listMyFiles(workspace: Workspace) {
  const me = await findMe(workspace)
  return me ? listOf(workspace, me.id) : []
}

export async function addFile(
  workspace: Workspace,
  values: { employeeId: string; kind: FileKind; name: string; isShared: boolean },
  content: Uint8Array
): Promise<string> {
  if (content.byteLength > LARGEST_FILE)
    throw new AppError("INVALID", "A file can have 4 MB at most.", "file")
  const type = findFileType(content)
  if (!type)
    throw new AppError("INVALID", "Only PDF, JPG and PNG files can be kept here.", "file")
  const { tx, access } = await openFiles(workspace, "employeeFile.add")
  const employee = await lockEmployee(workspace, values.employeeId)
  if (!access.can("employeeFile.add", employee.branchId)) throw notAllowed()
  const orgId = access.organisation.id
  const count = await tx.$count(
    employeeFiles,
    and(eq(employeeFiles.orgId, orgId), eq(employeeFiles.employeeId, employee.id))
  )
  if (count >= MOST_FILES)
    throw new AppError(
      "CONFLICT",
      `${MOST_FILES} files at most for one person. Remove an old one first.`,
      "file"
    )
  const [file] = await tx
    .insert(employeeFiles)
    .values({
      orgId,
      employeeId: employee.id,
      kind: values.kind,
      name: safeFileName(values.name, type),
      type,
      bytes: content.byteLength,
      isShared: values.isShared,
      addedBy: access.user.id,
    })
    .returning()
  await tx.insert(employeeFileContents).values({
    fileId: file.id,
    orgId,
    sealed: encrypt(content, contextOf(orgId, file.id)),
  })
  await record(workspace, employee, "fileAdded", file)
  return file.id
}

/** For HR, and for the person themselves when the file is shared. Every opening is in the history. */
export async function openFile(workspace: Workspace, id: string) {
  const { tx, access } = workspace
  const orgId = access.organisation.id
  const isForHr = access.branches.some((branch) =>
    access.can("employeeFile.view", branch.id)
  )
  if (isForHr) await openFiles(workspace, "employeeFile.view")
  let file = await findFile(workspace, id)
  if (!file && isForHr) {
    // Not in a branch of theirs, but it may be their own.
    await tx.execute(sql`select set_config('app.files', '', true)`)
    file = await findFile(workspace, id)
  }
  if (!file) throw notFound("The file")
  const [content] = await tx
    .select({ sealed: employeeFileContents.sealed })
    .from(employeeFileContents)
    .where(
      and(eq(employeeFileContents.orgId, orgId), eq(employeeFileContents.fileId, id))
    )
  if (!content) throw notFound("The file")
  await record(workspace, file.employee, "fileOpened", file)
  return {
    name: file.name,
    type: file.type,
    content: decryptBytes(content.sealed, contextOf(orgId, id)),
  }
}

async function findFile({ tx, access }: Workspace, id: string) {
  const [file] = await tx
    .select({
      name: employeeFiles.name,
      kind: employeeFiles.kind,
      type: employeeFiles.type,
      employee: {
        id: employees.id,
        name: employees.name,
        code: employees.code,
        branchId: employees.branchId,
      },
    })
    .from(employeeFiles)
    .innerJoin(employees, eq(employees.id, employeeFiles.employeeId))
    .where(and(eq(employeeFiles.orgId, access.organisation.id), eq(employeeFiles.id, id)))
  return file
}

/** Gone for good, contents and all. Only its name stays in the history. */
export async function removeFile(workspace: Workspace, id: string) {
  const { tx, access } = await openFiles(workspace, "employeeFile.delete")
  const file = await findFile(workspace, id)
  if (!file) throw notFound("The file")
  await tx
    .delete(employeeFiles)
    .where(and(eq(employeeFiles.orgId, access.organisation.id), eq(employeeFiles.id, id)))
  await record(workspace, file.employee, "fileRemoved", file)
}
