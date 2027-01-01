import { useEffect } from "react"
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  ChatAdminKeysDocument,
  ChatKeysDocument,
  OpenChatPinDocument,
  SaveChatAdminKeyDocument,
  SetChatPinDocument,
  ShareChatKeysDocument,
  StartChatDeviceDocument,
  SwitchChatOnDocument,
  type ChatKeysQuery,
} from "@/graphql/generated/graphql"
import { ApiError, callApi } from "@/lib/api"
import {
  adminContext,
  lockKeys,
  makeDeviceKey,
  makeKeys,
  openSealed,
  proveKnowing,
  readyKeys,
  sealFor,
  setContext,
  unlockKeys,
  type Bytes,
  type DeviceKey,
  type Receiver,
} from "@/shared/chat/crypto"
import type { Home, Me, Place } from "./chat-device"
import { readDevices, saveDevice } from "./device-store"

/**
 * The keys of this person on this device. They are made by themselves, so that nobody is asked for
 * anything before the first message. A new device makes new ones and shares them with the others.
 */

export type MyKeys = ChatKeysQuery["chatKeys"]
type KeySet = MyKeys["sets"][number]
export type MyDevice = MyKeys["devices"][number]

const openSet = (set: KeySet, sealed: string, device: DeviceKey | Receiver, id: string) =>
  openSealed(sealed, device, set.signingKey, setContext(set.exchangeKey, id))

const isAboutTheKey = (error: unknown) =>
  error instanceof ApiError && error.code === "CONFLICT" && error.field === "key"

/** Two tabs must not start two devices. */
const inTurn = async <Result>(at: Place, work: () => Promise<Result>) =>
  "locks" in navigator
    ? await navigator.locks.request(`bizora chat ${at.organisation}`, work)
    : work()

async function load(at: Place) {
  const known = await readDevices(at.organisation)
  const { chatKeys } = await callApi(ChatKeysDocument, {
    at,
    known: known.map(({ id }) => id).slice(-50),
  })
  const device = known.find(({ id }) => id === chatKeys.deviceId) ?? null
  return { chatKeys, device }
}

/** New keys, sealed for this device and for every other one of this person. */
async function startHere(at: Place, { devices }: MyKeys) {
  const device = await makeDeviceKey()
  const { publicKeys, secret } = await makeKeys()
  const { signing } = await readyKeys(secret)
  const copies = await Promise.all(
    [...devices, device].map(async ({ id, exchangeKey }) => ({
      deviceId: id,
      sealed: await sealFor(
        secret,
        exchangeKey,
        signing,
        setContext(publicKeys.exchangeKey, id)
      ),
    }))
  )
  // First here, so that nothing is sealed for a key that gets lost.
  await saveDevice(at.organisation, device)
  await callApi(StartChatDeviceDocument, {
    at,
    values: { deviceId: device.id, deviceKey: device.exchangeKey, ...publicKeys, copies },
  })
}

/** Null when this device has to start first. */
async function openHere({ sets }: MyKeys, device: DeviceKey): Promise<Me | null> {
  const now = sets.find((set) => set.isNow)
  const opened = await Promise.all(
    sets.map(async (set) => {
      const secret =
        set.sealed &&
        (await openSet(set, set.sealed, device, device.id).catch(() => null))
      return secret ? [{ set, keys: await readyKeys(secret) }] : []
    })
  )
  const all = opened.flat()
  const current = all.find(({ set }) => set.id === now?.id)
  if (!current) return null
  return {
    keysId: current.set.id,
    exchangeKey: current.set.exchangeKey,
    signingKey: current.set.signingKey,
    keys: current.keys,
    deviceId: device.id,
    sets: new Map(
      all.map(({ set, keys }) => [
        set.id,
        { exchange: keys.exchange, exchangeKey: set.exchangeKey },
      ])
    ),
  }
}

export const readMyKeys = (at: Place): Promise<Me> =>
  inTurn(at, async () => {
    for (let tries = 1; ; tries++) {
      const { chatKeys, device } = await load(at)
      const me = device && (await openHere(chatKeys, device))
      if (me) {
        if (chatKeys.needsAdminKey) await switchChatOn(at, me)
        return me
      }
      if (tries === 4) throw new Error("The keys of this device could not be made")
      try {
        await startHere(at, chatKeys)
      } catch (error) {
        // Another device started at the same moment.
        if (!isAboutTheKey(error)) throw error
      }
    }
  })

const nameOfQuery = (at: Place, keysId: string | undefined) =>
  ["my chat keys", at.organisation, keysId ?? "none"] as const

/** For parts of the app that are no component. `keysId` is which ones the server has as the newest. */
export const fetchMyKeys = (queries: QueryClient, at: Place, keysId: string) =>
  queries.fetchQuery({
    queryKey: nameOfQuery(at, keysId),
    queryFn: () => readMyKeys(at),
    staleTime: Infinity,
  })

/** Ready to chat, without a question. Other devices may make newer keys at any time. */
export function useMyKeys(home: Home | undefined) {
  const { at } = useWorkspace().settings
  const queries = useQueryClient()
  const keysId = home?.mine?.id
  const query = useQuery({
    queryKey: nameOfQuery(at, keysId),
    queryFn: () => readMyKeys(at),
    enabled: home !== undefined,
    networkMode: "always",
    staleTime: Infinity,
  })
  const made = query.data?.keysId
  const isOn = home?.adminKey?.isReady ?? false
  useEffect(() => {
    if (made && (made !== keysId || !isOn))
      void queries.invalidateQueries({ queryKey: ["ChatHome"] })
  }, [made, keysId, isOn, queries])
  return query
}

// ---------- The super admin ----------

/** The private key of the super admin, for the keys of the owner. Only their devices open it. */
async function makeAdminKey(at: Place, me: Me) {
  const { publicKeys, secret } = await makeKeys()
  return {
    at,
    values: {
      exchangeKey: publicKeys.exchangeKey,
      ownerKeysId: me.keysId,
      sealed: await sealFor(
        secret,
        me.exchangeKey,
        me.keys.signing,
        adminContext(publicKeys.exchangeKey, me.keysId)
      ),
    },
  }
}

/** Without it nobody could write, because every chat is sealed for the super admin as well. */
const switchChatOn = async (at: Place, me: Me) =>
  callApi(SwitchChatOnDocument, await makeAdminKey(at, me))
export const renewAdminKey = async (at: Place, me: Me) =>
  callApi(SaveChatAdminKeyDocument, await makeAdminKey(at, me))

export type AdminKeys = ReadonlyMap<string, Receiver>

/** Those that this device can open. Older ones may need the older keys of the owner. */
export async function openAdminKeys(at: Place, me: Me): Promise<AdminKeys> {
  const [{ chatAdminKeys }, { chatKeys }] = [
    await callApi(ChatAdminKeysDocument, { at }),
    await callApi(ChatKeysDocument, { at, known: [me.deviceId] }),
  ]
  const opened = new Map<string, Receiver>()
  for (const { id, exchangeKey, ownerKeysId, sealed } of chatAdminKeys) {
    const mine = me.sets.get(ownerKeysId)
    const maker = chatKeys.sets.find((set) => set.id === ownerKeysId)
    if (!mine || !maker) continue
    const context = adminContext(exchangeKey, ownerKeysId)
    const secret = await openSealed(sealed, mine, maker.signingKey, context).catch(
      () => null
    )
    if (secret)
      opened.set(id, { exchange: (await readyKeys(secret)).exchange, exchangeKey })
  }
  return opened
}

// ---------- Other devices ----------

/** What one device has and the other one lacks. */
export const missingOn = (device: MyDevice, { devices, deviceId }: MyKeys) => {
  const here = devices.find(({ id }) => id === deviceId)?.keysIds ?? []
  return here.filter((id) => !device.keysIds.includes(id))
}

/** Seals the keys that this device has for another one of the same person. */
async function sealSets(
  at: Place,
  target: { id: string; exchangeKey: string },
  skip: string[]
) {
  const { chatKeys, device } = await load(at)
  if (!device) throw new Error("This device has no keys")
  const copies = await Promise.all(
    chatKeys.sets.map(async (set) => {
      if (!set.sealed || skip.includes(set.id)) return []
      const secret = await openSet(set, set.sealed, device, device.id)
      return [await sealOne(set, secret, target)]
    })
  )
  return copies.flat()
}

async function sealOne(
  set: KeySet,
  secret: Bytes,
  target: { id: string; exchangeKey: string }
) {
  const { signing } = await readyKeys(secret)
  const context = setContext(set.exchangeKey, target.id)
  return {
    keysId: set.id,
    sealed: await sealFor(secret, target.exchangeKey, signing, context),
  }
}

export async function shareWith(at: Place, target: MyDevice) {
  const copies = await sealSets(at, target, target.keysIds)
  if (copies.length > 0)
    await callApi(ShareChatKeysDocument, { at, deviceId: target.id, copies })
}

// ---------- The PIN ----------

/** The PIN is like one more device, whose private key is locked with it. */
export async function savePin(at: Place, pin: string) {
  const { publicKeys, secret } = await makeKeys()
  const locked = await lockKeys(secret, pin)
  const target = { id: crypto.randomUUID(), exchangeKey: publicKeys.exchangeKey }
  await callApi(SetChatPinDocument, {
    at,
    values: {
      deviceId: target.id,
      deviceKey: target.exchangeKey,
      ...locked,
      copies: await sealSets(at, target, []),
    },
  })
}

/** Brings the older keys to this device. The PIN itself is never sent. */
export async function bringBack(at: Place, salt: string, pin: string) {
  const proof = await proveKnowing(pin, salt)
  const { openChatPin } = await callApi(OpenChatPinDocument, { at, proof })
  const { deviceId, exchangeKey, backup } = openChatPin
  const secret = await unlockKeys({ salt, backup }, pin)
  const receiver = { exchange: (await readyKeys(secret)).exchange, exchangeKey }
  const { chatKeys, device } = await load(at)
  if (!device) throw new Error("This device has no keys")
  const copies = await Promise.all(
    openChatPin.copies.map(async ({ keysId, sealed }) => {
      const set = chatKeys.sets.find(({ id }) => id === keysId)
      if (!set || set.sealed) return []
      const opened = await openSet(set, sealed, receiver, deviceId).catch(() => null)
      return opened ? [await sealOne(set, opened, device)] : []
    })
  )
  if (copies.flat().length > 0)
    await callApi(ShareChatKeysDocument, {
      at,
      deviceId: device.id,
      copies: copies.flat(),
    })
}
