import "server-only"
import { and, asc, desc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm"
import {
  MOST_DEVICES,
  type NewDevice,
  type NewPin,
  type SharedKeys,
} from "@/shared/chat/chat.schema"
import {
  chatDeviceKeys,
  chatDevices,
  chatMembers,
  chatPersonKeys,
  chatPins,
} from "../../db/schema"
import { AppError, notFound } from "../../errors"
import { decrypt, encrypt, hashCode, isSame } from "../../security/crypto"
import { forgetTries, limitRate } from "../../security/rate-limit"
import { refuseDemo } from "../access/demo"
import type { Workspace } from "../access/workspace"
import { describeDevice } from "../auth/auth.service"
import { currentAdminKey, orgOf } from "./chat.service"

/**
 * The keys of a person and the devices that have them. Everything secret comes sealed and is only
 * kept here. Each person reaches nothing but their own rows, see drizzle/0082_chat_devices_security.sql.
 *
 * A new device makes new keys, so it can chat at once without asking anything. It seals them for
 * the other devices too. What was written before stays closed on it, until one of those shares the
 * older keys, or the person enters their PIN.
 */

/** Strangers share a demo login, and each of them comes with a new browser. */
const MOST_OF_DEMO = 3
/** Of a demo login there would be thousands. */
const MOST_SETS = 300

const meOf = ({ access }: Workspace) => access.user.id
const placeOf = (workspace: Workspace) => ({
  orgId: orgOf(workspace),
  userId: meOf(workspace),
})

const changed = () =>
  new AppError("CONFLICT", "Your devices changed meanwhile. Try again.", "key")

/** The keys that messages for this person are sealed for now. */
export async function findMine(workspace: Workspace) {
  const [mine] = await workspace.tx
    .select({
      id: chatPersonKeys.id,
      exchangeKey: chatPersonKeys.exchangeKey,
      signingKey: chatPersonKeys.signingKey,
    })
    .from(chatPersonKeys)
    .where(
      and(
        eq(chatPersonKeys.orgId, orgOf(workspace)),
        eq(chatPersonKeys.userId, meOf(workspace)),
        isNull(chatPersonKeys.replacedAt)
      )
    )
  return mine as typeof mine | undefined
}

/** All they ever had, for what was written before. */
export const mySets = ({ tx, access }: Workspace) =>
  tx
    .select({ id: chatPersonKeys.id })
    .from(chatPersonKeys)
    .where(
      and(
        eq(chatPersonKeys.orgId, access.organisation.id),
        eq(chatPersonKeys.userId, access.user.id)
      )
    )

const ofMine = (workspace: Workspace) =>
  and(
    eq(chatDevices.orgId, orgOf(workspace)),
    eq(chatDevices.userId, meOf(workspace)),
    isNull(chatDevices.removedAt)
  )

const findDevices = ({ tx, ...rest }: Workspace) =>
  tx
    .select()
    .from(chatDevices)
    .where(ofMine({ tx, ...rest }))
    .orderBy(desc(chatDevices.isPin), desc(chatDevices.seenAt))

/** One after the other, so that no device is forgotten by another that starts at the same time. */
const takeTurns = (workspace: Workspace) =>
  workspace.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`chat devices ${orgOf(workspace)} ${meOf(workspace)}`}, 0))`
  )

/** `known` are the devices that this browser was before. At most one of them is this person's. */
export async function loadKeys(workspace: Workspace, known: string[]) {
  const { tx, access } = workspace
  const devices = await findDevices(workspace)
  const device = devices.find(({ id, isPin }) => !isPin && known.includes(id))
  if (device)
    await tx
      .update(chatDevices)
      .set({ seenAt: sql`now()` })
      .where(
        and(
          eq(chatDevices.id, device.id),
          // Asked on every page, written once an hour.
          sql`${chatDevices.seenAt} < now() - interval '1 hour'`
        )
      )
  const sets = await tx
    .select({
      id: chatPersonKeys.id,
      exchangeKey: chatPersonKeys.exchangeKey,
      signingKey: chatPersonKeys.signingKey,
      isNow: sql<boolean>`${chatPersonKeys.replacedAt} is null`,
    })
    .from(chatPersonKeys)
    .where(
      and(
        eq(chatPersonKeys.orgId, orgOf(workspace)),
        eq(chatPersonKeys.userId, meOf(workspace))
      )
    )
    .orderBy(desc(chatPersonKeys.id))
    .limit(access.user.demo ? 20 : MOST_SETS)
  const copies =
    devices.length === 0
      ? []
      : await tx
          .select({
            keysId: chatDeviceKeys.keysId,
            deviceId: chatDeviceKeys.deviceId,
            sealed: chatDeviceKeys.sealed,
          })
          .from(chatDeviceKeys)
          .where(
            inArray(
              chatDeviceKeys.deviceId,
              devices.map(({ id }) => id)
            )
          )
  return {
    deviceId: device?.id ?? null,
    isDemo: access.user.demo ?? false,
    needsAdminKey: access.isOwner && !(await currentAdminKey(workspace))?.ownerKeysId,
    sets: sets.map((set) => ({
      ...set,
      sealed:
        copies.find((copy) => copy.keysId === set.id && copy.deviceId === device?.id)
          ?.sealed ?? null,
    })),
    devices: devices.map(({ id, exchangeKey, name, isPin, createdAt }) => ({
      id,
      exchangeKey,
      name,
      isPin,
      createdAt,
      keysIds: copies.filter((copy) => copy.deviceId === id).map(({ keysId }) => keysId),
    })),
  }
}

/** Starts the chat on a device. Nobody is asked anything. */
export async function startDevice(
  workspace: Workspace,
  { deviceId, deviceKey, exchangeKey, signingKey, copies }: NewDevice
) {
  const { tx, access, client } = workspace
  await limitRate("chatDevice", `${orgOf(workspace)}:${meOf(workspace)}`)
  await takeTurns(workspace)
  const most = access.user.demo ? MOST_OF_DEMO : MOST_DEVICES
  const devices = await findDevices(workspace)
  const named = new Set(copies.map((copy) => copy.deviceId))
  // All of them have to get the new keys, or the person would lose messages there.
  if (
    named.size !== copies.length ||
    copies.length !== devices.length + 1 ||
    !named.has(deviceId) ||
    !devices.every(({ id }) => named.has(id))
  )
    throw changed()
  const place = placeOf(workspace)
  const kept = [
    ...devices.filter(({ isPin }) => isPin),
    ...devices.filter(({ isPin }) => !isPin).slice(0, most - 1),
  ].map(({ id }) => id)
  await tx
    .update(chatDevices)
    .set({ removedAt: sql`now()` })
    .where(
      and(
        ofMine(workspace),
        kept.length > 0 ? notInArray(chatDevices.id, kept) : undefined
      )
    )
  await tx.insert(chatDevices).values({
    ...place,
    id: deviceId,
    exchangeKey: deviceKey,
    name: describeDevice(client.userAgent),
  })
  await tx
    .update(chatPersonKeys)
    .set({ replacedAt: sql`now()` })
    .where(
      and(
        eq(chatPersonKeys.orgId, place.orgId),
        eq(chatPersonKeys.userId, place.userId),
        isNull(chatPersonKeys.replacedAt)
      )
    )
  const [{ id: keysId }] = await tx
    .insert(chatPersonKeys)
    .values({ ...place, exchangeKey, signingKey })
    .returning({ id: chatPersonKeys.id })
  await tx
    .insert(chatDeviceKeys)
    .values(copies.map((copy) => ({ ...place, keysId, ...copy })))
  return keysId
}

const addCopies = async (workspace: Workspace, { deviceId, copies }: SharedKeys) => {
  const sets = (await mySets(workspace)).map(({ id }) => id)
  if (!copies.every(({ keysId }) => sets.includes(keysId))) throw notFound("The keys")
  await workspace.tx
    .insert(chatDeviceKeys)
    .values(copies.map((copy) => ({ ...placeOf(workspace), deviceId, ...copy })))
    .onConflictDoNothing()
}

/** A device that has older keys gives them to another one of the same person. */
export async function shareKeys(workspace: Workspace, values: SharedKeys) {
  const devices = await findDevices(workspace)
  if (!devices.some(({ id }) => id === values.deviceId)) throw notFound("The device")
  await addCopies(workspace, values)
}

// ---------- The PIN ----------

const pinContext = (deviceId: string) => `chat-backup:${deviceId}`
const hashProof = (proof: string, deviceId: string) =>
  hashCode(proof, `chat-pin:${deviceId}`)

async function findPin(workspace: Workspace) {
  const [pin] = await workspace.tx
    .select()
    .from(chatPins)
    .where(
      and(eq(chatPins.orgId, orgOf(workspace)), eq(chatPins.userId, meOf(workspace)))
    )
  return pin as typeof pin | undefined
}

export async function describePin(workspace: Workspace) {
  const pin = await findPin(workspace)
  return pin ? { salt: pin.salt, locksAll: pin.locksAll } : null
}

/** Right or wrong, and not open to guessing. Only wrong ones count. */
async function needPin(workspace: Workspace, proof: string) {
  const subject = `${orgOf(workspace)}:${meOf(workspace)}`
  await limitRate("chatPin", subject)
  const pin = await findPin(workspace)
  if (!pin) throw notFound("Your chat PIN")
  if (!isSame(pin.proofHash, hashProof(proof, pin.deviceId)))
    throw new AppError("INVALID", "That is not your chat PIN.", "pin")
  await forgetTries("chatPin", subject)
  return pin
}

export const checkPin = async (workspace: Workspace, proof: string) => {
  await needPin(workspace, proof)
}

/** What the PIN opens: its own private key, and with that the keys of the person. */
export async function openPin(workspace: Workspace, proof: string) {
  const { deviceId, sealed } = await needPin(workspace, proof)
  const [device] = await workspace.tx
    .select({ exchangeKey: chatDevices.exchangeKey })
    .from(chatDevices)
    .where(eq(chatDevices.id, deviceId))
  return {
    deviceId,
    exchangeKey: device.exchangeKey,
    backup: decrypt(sealed, pinContext(deviceId)),
    copies: await workspace.tx
      .select({
        keysId: chatDeviceKeys.keysId,
        sealed: chatDeviceKeys.sealed,
      })
      .from(chatDeviceKeys)
      .where(eq(chatDeviceKeys.deviceId, deviceId))
      .orderBy(asc(chatDeviceKeys.keysId)),
  }
}

/** The first PIN, or another one in place of it. */
export async function setPin(workspace: Workspace, values: NewPin) {
  const { tx, access } = workspace
  refuseDemo(access.user, "have a chat PIN")
  await takeTurns(workspace)
  const mine = await findMine(workspace)
  if (!mine || !values.copies.some(({ keysId }) => keysId === mine.id)) throw changed()
  const old = await findPin(workspace)
  if (old) await dropPin(workspace, old.deviceId)
  const place = placeOf(workspace)
  const { deviceId, deviceKey, salt, proof, backup, copies } = values
  await tx
    .insert(chatDevices)
    .values({ ...place, id: deviceId, exchangeKey: deviceKey, name: "PIN", isPin: true })
  await tx.insert(chatPins).values({
    ...place,
    deviceId,
    salt,
    proofHash: hashProof(proof, deviceId),
    // Locked by the PIN already. Once more with the key of the server, which no copy of the
    // database has.
    sealed: encrypt(backup, pinContext(deviceId)),
    locksAll: old?.locksAll ?? false,
  })
  await addCopies(workspace, { deviceId, copies })
}

async function dropPin(workspace: Workspace, deviceId: string) {
  await workspace.tx.delete(chatPins).where(eq(chatPins.deviceId, deviceId))
  await workspace.tx
    .update(chatDevices)
    .set({ removedAt: sql`now()` })
    .where(eq(chatDevices.id, deviceId))
}

/** Also for somebody who forgot it. Their password or app showed already who they are. */
export async function removePin(workspace: Workspace) {
  const old = await findPin(workspace)
  if (!old) return
  await dropPin(workspace, old.deviceId)
  await workspace.tx
    .update(chatMembers)
    .set({ locked: false })
    .where(
      and(
        eq(chatMembers.orgId, orgOf(workspace)),
        eq(chatMembers.userId, meOf(workspace)),
        eq(chatMembers.locked, true)
      )
    )
}

export async function needAnyPin(workspace: Workspace) {
  if (!(await findPin(workspace)))
    throw new AppError("CONFLICT", "Choose a chat PIN first, under Security.")
}

/** Whether the whole chat asks for the PIN. */
export async function lockAll(workspace: Workspace, on: boolean) {
  await needAnyPin(workspace)
  await workspace.tx
    .update(chatPins)
    .set({ locksAll: on })
    .where(
      and(eq(chatPins.orgId, orgOf(workspace)), eq(chatPins.userId, meOf(workspace)))
    )
}
