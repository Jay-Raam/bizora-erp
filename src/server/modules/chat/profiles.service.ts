import "server-only"
import { and, asc, eq, isNull, sql } from "drizzle-orm"
import sharp from "sharp"
import { ONLINE_SECONDS, PHOTO_SIZE, type Availability } from "@/shared/chat/chat.schema"
import { LARGEST_IMAGE } from "@/shared/documents/branding"
import { findFileType } from "@/shared/people/files"
import {
  chatPersonKeys,
  chatProfiles,
  chatSeen,
  memberships,
  users,
} from "../../db/schema"
import { AppError, notFound } from "../../errors"
import { decryptBytes, encrypt } from "../../security/crypto"
import { refuseDemo } from "../access/demo"
import type { Workspace } from "../access/workspace"
import { needClean } from "./words.service"

/** What people show of themselves: a photo, a few words, and their place in the company. */

const contextOf = (orgId: string, userId: string) => `chat-photo:${orgId}:${userId}`
/** A small file can hold a picture that fills the memory. */
const MOST_DOTS = 40_000_000

const isOver = sql`${chatProfiles.availableAgain} <= now()`
const availabilityNow = {
  availability: sql<Availability>`case when ${isOver} then '' else coalesce(${chatProfiles.availability}, '') end`,
  availableAgain: sql<
    string | null
  >`case when ${isOver} then null else ${chatProfiles.availableAgain} end`,
}

/** Everybody in the team, also the person who asks. */
export async function listPeople({ tx, access }: Workspace) {
  const people = await tx
    .select({
      id: users.id,
      name: users.name,
      ready: sql<boolean>`${chatPersonKeys.id} is not null`,
      seenAt: chatSeen.seenAt,
      online: sql<boolean>`coalesce(${chatSeen.seenAt} > now() - make_interval(secs => ${ONLINE_SECONDS}), false)`,
      about: sql<string>`coalesce(${chatProfiles.about}, '')`,
      photo: chatProfiles.photoVersion,
      ...availabilityNow,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .leftJoin(
      chatPersonKeys,
      and(
        eq(chatPersonKeys.orgId, memberships.orgId),
        eq(chatPersonKeys.userId, memberships.userId),
        isNull(chatPersonKeys.replacedAt)
      )
    )
    .leftJoin(
      chatSeen,
      and(eq(chatSeen.orgId, memberships.orgId), eq(chatSeen.userId, memberships.userId))
    )
    .leftJoin(
      chatProfiles,
      and(
        eq(chatProfiles.orgId, memberships.orgId),
        eq(chatProfiles.userId, memberships.userId)
      )
    )
    .where(eq(memberships.orgId, access.organisation.id))
    .orderBy(asc(users.name))
  const { rows } = await tx.execute<{
    user_id: string
    job: string
    department: string
    branch: string
  }>(sql`select * from chat_directory()`)
  const places = new Map(rows.map((row) => [row.user_id, row]))
  return people.map((person) => {
    const { job = "", department = "", branch = "" } = places.get(person.id) ?? {}
    const availableAgain = person.availableAgain ? new Date(person.availableAgain) : null
    return { ...person, availableAgain, job, department, branch }
  })
}

export const saveProfile = (
  { tx, access }: Workspace,
  values: Partial<typeof chatProfiles.$inferInsert>
) =>
  tx
    .insert(chatProfiles)
    .values({ orgId: access.organisation.id, userId: access.user.id, ...values })
    .onConflictDoUpdate({
      target: [chatProfiles.orgId, chatProfiles.userId],
      set: values,
    })

export async function saveAbout(workspace: Workspace, about: string) {
  refuseDemo(workspace.access.user, "change its profile")
  await needClean(workspace, about, "about")
  await saveProfile(workspace, { about })
}

/** Drawn again as a small square, which also leaves out where a photo was taken. */
export async function savePhoto(workspace: Workspace, content: Uint8Array | null) {
  const { access } = workspace
  refuseDemo(access.user, "change its profile")
  if (!content)
    return void (await saveProfile(workspace, { photo: null, photoVersion: null }))
  if (content.byteLength > LARGEST_IMAGE)
    throw new AppError("INVALID", "A picture can have 2 MB at most.", "file")
  const type = findFileType(content)
  if (type !== "image/png" && type !== "image/jpeg")
    throw new AppError("INVALID", "Only PNG and JPG pictures can be used.", "file")
  const photo = await sharp(content, { limitInputPixels: MOST_DOTS })
    .rotate()
    .resize({ width: PHOTO_SIZE, height: PHOTO_SIZE, fit: "cover" })
    .flatten({ background: "#fff" })
    .jpeg({ quality: 82 })
    .toBuffer()
    .catch(() => {
      throw new AppError(
        "INVALID",
        "This picture cannot be read. Save it again as PNG or JPG, and try once more.",
        "file"
      )
    })
  await saveProfile(workspace, {
    photo: encrypt(photo, contextOf(access.organisation.id, access.user.id)),
    photoVersion: crypto.randomUUID(),
  })
}

export async function openPhoto({ tx, access }: Workspace, userId: string) {
  const orgId = access.organisation.id
  const [found] = await tx
    .select({ photo: chatProfiles.photo, version: chatProfiles.photoVersion })
    .from(chatProfiles)
    .innerJoin(
      memberships,
      and(eq(memberships.orgId, orgId), eq(memberships.userId, chatProfiles.userId))
    )
    .where(and(eq(chatProfiles.orgId, orgId), eq(chatProfiles.userId, userId)))
  if (!found?.photo) throw notFound("The photo")
  return {
    version: found.version,
    content: decryptBytes(found.photo, contextOf(orgId, userId)),
  }
}
