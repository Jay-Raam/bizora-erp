import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { getConfig } from "@/server/config"
import { handleCron } from "@/server/http/cron-handler"
import { readClient } from "@/server/http/request"
import { createTransport } from "@/server/modules/mail/transport"
import { sha256 } from "@/server/security/crypto"
import { limitRate } from "@/server/security/rate-limit"
import { getRedis } from "@/server/security/redis"
import { APP, lastEmail, newEmail, register } from "./browser"

// Made up for these tests.
const SECRET = "only for these tests, not a real one"

beforeEach(() => {
  process.env.VERCEL = "1"
  getConfig().CRON_SECRET = SECRET
})
afterEach(() => {
  delete process.env.VERCEL
  getConfig().CRON_SECRET = ""
})

const call = (authorization?: string) =>
  handleCron(
    new Request(`${APP}/api/cron`, { headers: authorization ? { authorization } : {} })
  )

describe("on Vercel", () => {
  it("does the daily work only for whoever knows the secret", async () => {
    expect((await call()).status).toBe(404)
    expect((await call("Bearer something else")).status).toBe(404)
    expect((await call(`Bearer ${SECRET}`)).status).toBe(200)
    getConfig().CRON_SECRET = ""
    // An empty secret must not mean that everybody knows it.
    expect((await call("Bearer ")).status).toBe(404)
  })
  it("sends the emails that wait during that call", async () => {
    const email = newEmail()
    await register("Somebody", email)
    expect(await lastEmail(email)).toBeDefined()
    await call(`Bearer ${SECRET}`)
    // A sent email keeps no contents.
    expect(await lastEmail(email)).toBeUndefined()
  })
  it("counts every request without Redis, and tries of passwords with it", async () => {
    const redis = await getRedis()
    // Only its own entries: other tests count in the same Redis at the same time.
    const isCounted = async (name: string, subject: string) =>
      (await redis.exists(`limit:${name}:${sha256(subject).toString("base64url")}`)) === 1
    const [person, other, email] = [newEmail("one"), newEmail("two"), newEmail()]
    for (let count = 0; count < 600; count++) await limitRate("requestUser", person)
    await expect(limitRate("requestUser", person)).rejects.toThrow(/Too many tries/)
    await limitRate("requestUser", other)
    expect(await isCounted("requestUser", person)).toBe(false)

    expect(await isCounted("passwordForEmail", email)).toBe(false)
    await limitRate("passwordForEmail", email)
    expect(await isCounted("passwordForEmail", email)).toBe(true)
  })
  it("takes the address that Vercel sets, and not one that a visitor made up", () => {
    const headers = new Headers({
      "x-real-ip": "6.6.6.6",
      "x-forwarded-for": "20.1.1.1",
    })
    expect(readClient(headers).ip).toBe("20.1.1.1")
    delete process.env.VERCEL
    expect(readClient(headers).ip).toBe("6.6.6.6")
  })
})

it("never writes to the made-up addresses of the sample people", async () => {
  const config = getConfig()
  const old = config.SMTP_URL
  // Nothing listens there, so an email that is really sent would fail.
  config.SMTP_URL = "smtp://nobody:nothing@127.0.0.1:1"
  try {
    const send = createTransport()
    const email = { subject: "Test", text: "Test", html: "Test" }
    await expect(send("meena@example.com", email)).resolves.toBeUndefined()
    await expect(send("meena@example.com.in", email)).rejects.toThrow()
  } finally {
    config.SMTP_URL = old
  }
})
