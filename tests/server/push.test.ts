import { createDecipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto"
import { eq } from "drizzle-orm"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { generateRequestDetails, WebPushError } from "web-push"
import { authDatabase } from "@/server/db/client"
import { users } from "@/server/db/schema"
import { sendWaitingNotices } from "@/server/modules/push/push.service"
import { pushKeys } from "@/server/security/push-keys"
import { makePhrase } from "@/shared/chat/crypto"
import { pushAddressSchema } from "@/shared/push/push.schema"
import {
  asDatabaseUser,
  createOrganisation,
  join,
  superuser,
  type TestOrganisation,
} from "./browser"
import { Device, READ, START, switchOn } from "./chat-device"

const SAVE = `mutation($endpoint: String!, $publicKey: String!, $secret: String!) { savePushDevice(endpoint: $endpoint, publicKey: $publicKey, secret: $secret) }`
const KNOWN = `query($endpoint: String!) { pushDeviceKnown(endpoint: $endpoint) }`
const REMOVE = `mutation($endpoint: String!) { removePushDevice(endpoint: $endpoint) }`
const GROUP = `mutation($at: PlaceInput!, $name: String!, $people: [ID!]!) { createChatGroup(at: $at, name: $name, people: $people) }`
const ARRANGE = `mutation($at: PlaceInput!, $id: ID!, $pinned: Boolean!, $muted: Boolean!) { arrangeChat(at: $at, id: $id, pinned: $pinned, muted: $muted) }`

/** What a browser hands out when somebody allows notifications. */
function newBrowser() {
  const keys = createECDH("prime256v1")
  keys.generateKeys()
  const secret = randomBytes(16)
  return {
    keys,
    secret,
    values: {
      endpoint: `https://fcm.googleapis.com/fcm/send/${randomBytes(12).toString("hex")}`,
      publicKey: keys.getPublicKey().toString("base64url"),
      secret: secret.toString("base64url"),
    },
  }
}

type Sent = { endpoint: string; notice: Record<string, unknown> }
let sent: Sent[] = []
let problem: number | null = null
beforeEach(() => {
  sent = []
  problem = null
})
vi.mock("web-push", async (original) => ({
  ...(await original<typeof import("web-push")>()),
  sendNotification: async ({ endpoint }: { endpoint: string }, payload: string) => {
    if (problem) throw new WebPushError("Gone", problem, {}, "", endpoint)
    sent.push({ endpoint, notice: JSON.parse(payload) })
  },
}))
/** Other tests share the database, so only the notices of this browser count. */
const send = async (browser: ReturnType<typeof newBrowser>) => {
  sent = []
  await sendWaitingNotices()
  return sent.filter(({ endpoint }) => endpoint === browser.values.endpoint)
}

let place: TestOrganisation
let anu: Device, bala: Device, chitra: Device
let chat: string
const phone = newBrowser()
beforeAll(async () => {
  place = await createOrganisation()
  const device = async (name: string) =>
    new Device(await join(place, "Viewer", "chennai", name), place.at)
  anu = await device("Anu")
  bala = await device("Bala")
  chitra = await device("Chitra")
  await switchOn(new Device(place.owner, place.at), makePhrase())
  await Promise.all([anu, bala, chitra].map((one) => one.setPin("48201736")))
  chat = await anu.do<string>(START, { personId: bala.person.id })
  await bala.person.browser.do(SAVE, phone.values)
})

describe("a notification", () => {
  it("says who wrote and how many, and never what", async () => {
    await anu.say(chat, "The salary list is ready")
    const [first] = await send(phone)
    expect(first.notice).toEqual({
      title: "Anu",
      body: "New message",
      path: `/o/${place.slug}/b/all/chat?with=${anu.person.id}`,
      tag: chat,
      badge: 1,
    })
    await superuser(async (client) => {
      const { rows } = await client.query(
        "select to_jsonb(n)::text as row from push_notices n"
      )
      expect(rows.every(({ row }) => !row.includes("salary"))).toBe(true)
    })
    await anu.say(chat, "Please check")
    expect((await send(phone))[0].notice).toMatchObject({
      body: "2 new messages",
      badge: 2,
    })
    // Nothing is sent twice, and the writer gets none.
    expect(await send(phone)).toEqual([])
  })

  it("names the group, and leaves out a muted one", async () => {
    const [newest] = (await bala.chat(chat)).messages
    await bala.do(READ, { id: chat, to: newest.id })
    const group = await anu.do<string>(GROUP, {
      name: "Diwali sale",
      people: [bala.person.id, chitra.person.id],
    })
    expect(await send(phone)).toEqual([])
    await chitra.say(group, "Hello all")
    expect((await send(phone))[0].notice).toMatchObject({
      title: "Diwali sale",
      body: "Chitra sent a message",
      path: `/o/${place.slug}/b/all/chat?group=${group}`,
      badge: 1,
    })
    await bala.do(ARRANGE, { id: group, pinned: false, muted: true })
    await chitra.say(group, "Again")
    expect(await send(phone)).toEqual([])
  })

  it("does not go to a browser that is gone, or to somebody who signed out or left", async () => {
    problem = 410
    await anu.say(chat, "One")
    await sendWaitingNotices()
    expect(await bala.person.browser.do(KNOWN, { endpoint: phone.values.endpoint })).toBe(
      false
    )

    problem = null
    await bala.person.browser.do(SAVE, phone.values)
    await anu.say(chat, "Two")
    expect(await send(phone)).toHaveLength(1)
    // Ended from another device, for example after the phone was lost.
    await superuser((client) =>
      client.query("update sessions set revoked_at = now() where user_id = $1", [
        bala.person.id,
      ])
    )
    await anu.say(chat, "Three")
    sent = []
    expect(await send(phone)).toEqual([])

    // Run out by itself is different: that is just an app that is closed.
    await superuser((client) =>
      client.query(
        "update sessions set revoked_at = null, expires_at = now() - interval '1 hour' where user_id = $1",
        [bala.person.id]
      )
    )
    await anu.say(chat, "Four")
    expect(await send(phone)).toHaveLength(1)
    await superuser((client) =>
      client.query("delete from memberships where user_id = $1", [bala.person.id])
    )
    const third = await anu.do<string>(START, { personId: chitra.person.id })
    await anu.say(third, "Bala left")
    sent = []
    expect(await send(phone)).toEqual([])
  })
})

describe("a browser", () => {
  it("belongs to whoever signed in last, and only they can remove it", async () => {
    const shared = newBrowser()
    const { endpoint } = shared.values
    await anu.person.browser.do(SAVE, shared.values)
    await chitra.person.browser.do(SAVE, shared.values)
    expect(await anu.person.browser.do(KNOWN, { endpoint })).toBe(false)
    expect(await chitra.person.browser.do(KNOWN, { endpoint })).toBe(true)
    await anu.person.browser.do(REMOVE, { endpoint })
    expect(await chitra.person.browser.do(KNOWN, { endpoint })).toBe(true)
    await chitra.person.browser.do(REMOVE, { endpoint })
    expect(await chitra.person.browser.do(KNOWN, { endpoint })).toBe(false)
  })

  it("is only accepted with an address of a real notification service", async () => {
    for (const bad of [
      "http://fcm.googleapis.com/fcm/send/x",
      "https://localhost/x",
      "https://169.254.169.254/latest/meta-data",
      "https://fcm.googleapis.com.evil.example.com/x",
      "https://fcm.googleapis.com:8443/x",
      "https://user@fcm.googleapis.com/x",
      "file:///etc/passwd",
    ])
      expect(pushAddressSchema.safeParse(bad).success, bad).toBe(false)
    for (const good of [
      "https://updates.push.services.mozilla.com/wpush/v2/x",
      "https://web.push.apple.com/x",
      "https://wns2-pn1p.notify.windows.com/w/?token=x",
    ])
      expect(pushAddressSchema.safeParse(good).success, good).toBe(true)
    const { error } = await anu.person.browser.send(SAVE, {
      ...newBrowser().values,
      endpoint: "https://intranet.example.com/x",
    })
    expect(error?.code).toBe("INVALID")
  })

  it("is refused for a shared demo login, and never shown to the app's database user", async () => {
    await authDatabase()
      .update(users)
      .set({ demo: true })
      .where(eq(users.id, chitra.person.id))
    const { error } = await chitra.person.browser.send(SAVE, newBrowser().values)
    expect(error?.code).toBe("NOT_ALLOWED")
    for (const table of ["push_devices", "push_notices"])
      await expect(
        asDatabaseUser(process.env.DATABASE_URL!, (client) =>
          client.query(`select 1 from ${table}`)
        )
      ).rejects.toThrow(/permission denied/)
  })
})

describe("what travels to the browser", () => {
  it("opens with the keys of that browser only, and is signed by us", async () => {
    const { keys, secret, values } = newBrowser()
    const { headers, body } = await generateRequestDetails(
      {
        endpoint: values.endpoint,
        keys: { p256dh: values.publicKey, auth: values.secret },
      },
      JSON.stringify({ title: "Anu" }),
      { vapidDetails: { subject: "https://app.example.com", ...pushKeys() } }
    )
    expect(String(headers.Authorization)).toContain(`k=${pushKeys().publicKey}`)
    expect(pushKeys()).toEqual(pushKeys())
    expect(body!.includes("Anu")).toBe(false)
    // Opened by hand as RFC 8291 describes it, the way a browser does.
    const salt = body!.subarray(0, 16)
    const sender = body!.subarray(21, 21 + body![20])
    const shared = keys.computeSecret(sender)
    const info = Buffer.concat([
      Buffer.from("WebPush: info\0"),
      keys.getPublicKey(),
      sender,
    ])
    const material = Buffer.from(hkdfSync("sha256", shared, secret, info, 32))
    const key = Buffer.from(
      hkdfSync("sha256", material, salt, "Content-Encoding: aes128gcm\0", 16)
    )
    const nonce = Buffer.from(
      hkdfSync("sha256", material, salt, "Content-Encoding: nonce\0", 12)
    )
    const sealed = body!.subarray(21 + body![20])
    const opener = createDecipheriv("aes-128-gcm", key, nonce).setAuthTag(
      sealed.subarray(-16)
    )
    const plain = Buffer.concat([opener.update(sealed.subarray(0, -16)), opener.final()])
    expect(plain.toString()).toContain('{"title":"Anu"}')
  })
})

describe("a call", () => {
  it("rings the other person only, and needs a chat of the two", async () => {
    const RING = `mutation($at: PlaceInput!, $id: ID!, $video: Boolean!) { ringPerson(at: $at, id: $id, video: $video) }`
    const [dina, esha] = await Promise.all(
      ["Dina", "Esha"].map(
        async (name) => new Device(await join(place, "Viewer", "chennai", name), place.at)
      )
    )
    await Promise.all([dina, esha].map((one) => one.setPin("48201736")))
    const tablet = newBrowser()
    await esha.person.browser.do(SAVE, tablet.values)
    const own = await dina.do<string>(START, { personId: esha.person.id })
    await dina.do(RING, { id: own, video: true })
    const [notice] = await send(tablet)
    expect(notice.notice).toMatchObject({
      title: "Dina",
      body: "Incoming video call",
      tag: `call-${own}`,
      path: `/o/${place.slug}/b/all/chat?with=${dina.person.id}`,
    })
    expect(await anu.codeOf(RING, { id: own, video: false })).toBe("NOT_FOUND")
    await esha.do(ARRANGE, { id: own, pinned: false, muted: true })
    await dina.do(RING, { id: own, video: false })
    expect(await send(tablet)).toEqual([])
    await authDatabase()
      .update(users)
      .set({ demo: true })
      .where(eq(users.id, dina.person.id))
    expect(await dina.codeOf(RING, { id: own, video: false })).toBe("NOT_ALLOWED")
  })
})
