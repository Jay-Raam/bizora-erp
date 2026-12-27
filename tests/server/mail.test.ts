import { eq, sql } from "drizzle-orm"
import { beforeEach, describe, expect, it } from "vitest"
import { authDatabase } from "@/server/db/client"
import { emailOutbox } from "@/server/db/schema"
import { queueEmail } from "@/server/modules/mail/outbox"
import { senderOf } from "@/server/modules/mail/transport"
import { sendWaitingEmails } from "@/server/modules/mail/send-waiting"
import { writeEmail, type Email } from "@/server/modules/mail/templates"
import { Browser, newEmail, register } from "./browser"

type Sent = { to: string; email: Email }
const rows = () => authDatabase().select().from(emailOutbox)

/** Sends everything waiting and returns what would have gone out. */
async function sendAll(): Promise<Sent[]> {
  const sent: Sent[] = []
  while (
    (await sendWaitingEmails(async (to, email) => void sent.push({ to, email }))) > 0
  );
  return sent
}

beforeEach(async () => {
  await authDatabase().delete(emailOutbox)
})

describe("sending emails", () => {
  it("sends nothing to addresses with no account, and never says so", async () => {
    const { email } = await register()
    await sendAll()
    const nobody = newEmail("nobody")
    for (const to of [email, nobody]) {
      await new Browser().do(`mutation($to: String!) { requestSignInCode(email: $to) }`, {
        to,
      })
    }
    expect((await sendAll()).map((message) => message.to)).toEqual([email])
  })
  it("tells the real owner when someone registers with their address, without a code", async () => {
    const { email } = await register()
    await authDatabase().delete(emailOutbox)
    await queueEmail(authDatabase(), {
      kind: "code",
      to: email,
      purpose: "register",
      code: "123456",
    })
    const [message] = await sendAll()
    expect(message.email.subject).toMatch(/already have an account/)
    expect(message.email.text).not.toContain("123456")
  })
  it("keeps the contents encrypted while waiting, and removes them after", async () => {
    await queueEmail(authDatabase(), {
      kind: "password-changed",
      to: "secret.person@example.com",
    })
    const [waiting] = await rows()
    expect(waiting.payload!.toString("utf8")).not.toContain("secret.person")
    await sendAll()
    expect((await rows())[0]).toMatchObject({ status: "sent", payload: null })
  })
  it("says nothing in a code email about where it was asked for", async () => {
    const { email } = await register()
    await authDatabase().delete(emailOutbox)
    await queueEmail(authDatabase(), {
      kind: "code",
      to: email,
      purpose: "sign-in",
      code: "123456",
    })
    const [message] = await sendAll()
    expect(message.email.text).toContain("123456")
    expect(message.email.text + message.email.html).not.toMatch(
      /asked for from|address \d/i
    )
  })
  it("does not send a code that has expired", async () => {
    const { email } = await register()
    await sendAll()
    await queueEmail(
      authDatabase(),
      { kind: "code", to: email, purpose: "sign-in", code: "123456" },
      new Date(Date.now() - 1000)
    )
    expect(await sendAll()).toEqual([])
  })
  it("tries again after a failure, then gives up", async () => {
    await queueEmail(authDatabase(), {
      kind: "password-changed",
      to: "person@example.com",
    })
    const fail = () => Promise.reject(new Error("Mail server is down"))
    expect(await sendWaitingEmails(fail)).toBe(1)
    expect(await sendWaitingEmails(fail)).toBe(0)
    for (let tries = 0; tries < 5; tries++) {
      await authDatabase()
        .update(emailOutbox)
        .set({ nextAttemptAt: sql`now()` })
        .where(eq(emailOutbox.status, "waiting"))
      await sendWaitingEmails(fail)
    }
    expect((await rows())[0]).toMatchObject({
      status: "failed",
      attempts: 6,
      lastError: "Mail server is down",
      payload: null,
    })
  })
  it("sends each email once when two processes work together", async () => {
    for (let index = 0; index < 10; index++) {
      await queueEmail(authDatabase(), {
        kind: "mfa-on",
        to: `person${index}@example.com`,
      })
    }
    const sent: string[] = []
    const send = async (to: string) => void sent.push(to)
    await Promise.all([
      sendWaitingEmails(send),
      sendWaitingEmails(send),
      sendWaitingEmails(send),
    ])
    expect(new Set(sent).size).toBe(10)
    expect(sent).toHaveLength(10)
  })
})

describe("writing emails", () => {
  const invite = (organisation: string) =>
    writeEmail(
      {
        kind: "invite",
        to: "a@example.com",
        organisation,
        role: "Viewer",
        invitedBy: "Mina",
      },
      false,
      "https://erp.example.com"
    )

  it("shows names as text, never as HTML", () => {
    expect(invite(`<img src=x onerror=alert(1)>`).html).not.toContain("<img")
  })
  it("keeps line breaks out of the subject", () => {
    expect(invite("Shop\r\nBcc: everyone@example.com").subject).not.toMatch(/[\r\n]/)
  })
})

it("sends every email under the app's own name, whatever the setting says", () => {
  const expected = { name: "Bizora", address: "no-reply@example.com" }
  expect(senderOf("Keel <no-reply@example.com>")).toEqual(expected)
  expect(senderOf("no-reply@example.com")).toEqual(expected)
})
