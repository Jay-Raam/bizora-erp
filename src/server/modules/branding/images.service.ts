import "server-only"
import { and, eq, sql } from "drizzle-orm"
import sharp from "sharp"
import {
  IMAGES,
  LARGEST_IMAGE,
  type ImageFacts,
  type ImageKind,
} from "@/shared/documents/branding"
import { findFileType } from "@/shared/people/files"
import { organisationImages } from "../../db/schema"
import { AppError, notFound } from "../../errors"
import { decryptBytes, encrypt } from "../../security/crypto"
import type { Workspace } from "../access/workspace"
import { recordHistory } from "../history/record"

/** Ties a picture to its company and kind, so that it cannot be used in another place. */
const contextOf = (orgId: string, kind: ImageKind) =>
  `organisation-image:${orgId}:${kind}`

/** PostgreSQL shows the signature only after this. Callers check the right first. */
async function openSignature({ tx }: Workspace) {
  await tx.execute(sql`select set_config('app.signature', 'on', true)`)
}

/** More dots than any logo needs. A small file can hold a picture that fills the memory. */
const MOST_DOTS = 40_000_000

/**
 * Draws the picture again as a PNG of its own. That leaves out everything else a file can carry, such
 * as the place where a photo was taken, and makes it small enough for emails and papers.
 */
async function redraw(kind: ImageKind, content: Uint8Array) {
  const type = findFileType(content)
  if (type !== "image/png" && type !== "image/jpeg")
    throw new AppError("INVALID", "Only PNG and JPG pictures can be used.", "file")
  const { width, height } = IMAGES[kind]
  try {
    const upright = await sharp(content, { limitInputPixels: MOST_DOTS })
      .rotate()
      .toBuffer()
    // White paper around a logo or signature would only make it look smaller.
    const cut = kind.startsWith("letterhead")
      ? upright
      : await sharp(upright)
          .trim({ threshold: 20 })
          .toBuffer()
          .catch(() => upright)
    return await sharp(cut)
      .resize({ width, height, fit: "inside", withoutEnlargement: true })
      .png({ compressionLevel: 9 })
      .toBuffer({ resolveWithObject: true })
  } catch {
    throw new AppError(
      "INVALID",
      "This picture cannot be read. Save it again as PNG or JPG, and try once more.",
      "file"
    )
  }
}

export async function saveImage(
  workspace: Workspace,
  kind: ImageKind,
  content: Uint8Array
): Promise<string> {
  const { tx, access } = workspace
  // Whoever has the signature can sign for the company.
  if (kind === "signature" && !workspace.proved)
    throw new AppError("PROOF_REQUIRED", "Confirm that it is you first.")
  if (content.byteLength > LARGEST_IMAGE)
    throw new AppError("INVALID", "A picture can have 2 MB at most.", "file")
  const { data, info } = await redraw(kind, content)
  if (kind === "signature") await openSignature(workspace)
  const orgId = access.organisation.id
  const values = {
    width: info.width,
    height: info.height,
    sealed: encrypt(data, contextOf(orgId, kind)),
  }
  const [saved] = await tx
    .insert(organisationImages)
    .values({ orgId, kind, ...values })
    .onConflictDoUpdate({
      target: [organisationImages.orgId, organisationImages.kind],
      set: { ...values, version: sql`uuidv7()` },
    })
    .returning({ version: organisationImages.version })
  await record(workspace, kind, "imageAdded")
  return saved.version
}

export async function removeImage(workspace: Workspace, kind: ImageKind) {
  if (kind === "signature") await openSignature(workspace)
  const removed = await workspace.tx
    .delete(organisationImages)
    .where(mine(workspace, kind))
    .returning({ kind: organisationImages.kind })
  if (removed.length === 0) throw notFound("The picture")
  await record(workspace, kind, "imageRemoved")
}

/** What pictures there are. That there is a signature is no secret, only how it looks. */
export async function listImages(workspace: Workspace): Promise<ImageFacts[]> {
  await openSignature(workspace)
  return workspace.tx
    .select({
      kind: organisationImages.kind,
      version: organisationImages.version,
      width: organisationImages.width,
      height: organisationImages.height,
    })
    .from(organisationImages)
    .where(eq(organisationImages.orgId, workspace.access.organisation.id))
}

export type Picture = ImageFacts & { content: Buffer }

export async function findImage(
  workspace: Workspace,
  kind: ImageKind
): Promise<Picture | null> {
  if (kind === "signature") await openSignature(workspace)
  const [image] = await workspace.tx
    .select()
    .from(organisationImages)
    .where(mine(workspace, kind))
  if (!image) return null
  const { sealed, orgId, ...facts } = image
  return { ...facts, content: decryptBytes(sealed, contextOf(orgId, kind)) }
}

export async function openImage(workspace: Workspace, kind: ImageKind): Promise<Picture> {
  const image = await findImage(workspace, kind)
  if (!image) throw notFound("The picture")
  return image
}

const mine = ({ access }: Workspace, kind: ImageKind) =>
  and(
    eq(organisationImages.orgId, access.organisation.id),
    eq(organisationImages.kind, kind)
  )

const record = (
  workspace: Workspace,
  kind: ImageKind,
  what: "imageAdded" | "imageRemoved"
) =>
  recordHistory(workspace, {
    action: `organisation.${what}`,
    entityType: "organisation",
    entityId: workspace.access.organisation.id,
    label: IMAGES[kind].label,
  })
