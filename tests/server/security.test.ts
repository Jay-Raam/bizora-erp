import { afterEach, describe, expect, it, vi } from "vitest"
import { authDatabase } from "@/server/db/client"
import { users } from "@/server/db/schema"
import { describeError } from "@/server/logger"
import { decrypt, encrypt } from "@/server/security/crypto"
import { hashPassword, verifyPassword } from "@/server/security/password"
import { createTotpSecret, findTotpStep, totpCode } from "@/server/security/totp"

describe("encryption", () => {
  it("reads back only what was written, for the same place", () => {
    const sealed = encrypt("₹ secret", "mfa:1")
    expect(decrypt(sealed, "mfa:1")).toBe("₹ secret")
    expect(() => decrypt(sealed, "mfa:2")).toThrow()
  })
  it("notices any change", () => {
    const sealed = encrypt("secret", "place")
    for (const index of [0, 12, sealed.length - 1]) {
      const changed = Buffer.from(sealed)
      changed[index] ^= 1
      expect(() => decrypt(changed, "place")).toThrow()
    }
  })
  it("never looks the same twice", () => {
    expect(encrypt("secret", "place").equals(encrypt("secret", "place"))).toBe(false)
  })
})

describe("passwords", () => {
  it("use Argon2id and accept only the right one", async () => {
    const stored = await hashPassword("correct horse battery")
    expect(stored).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/)
    expect(await verifyPassword("correct horse battery", stored)).toBe(true)
    expect(await verifyPassword("wrong", stored)).toBe(false)
    expect(await verifyPassword("no account has this password", undefined)).toBe(false)
  })
})

describe("authenticator codes", () => {
  // The published examples of RFC 6238, cut to 6 digits.
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ" // gitleaks:allow
  it.each([
    [59, "287082"],
    [1111111109, "081804"],
    [1234567890, "005924"],
    [2000000000, "279037"],
  ])("at %i seconds is %s", (seconds, code) => {
    expect(totpCode(secret, Math.floor(seconds / 30))).toBe(code)
  })
  it("accepts a clock 30 seconds off, but not more", () => {
    const now = 1_800_000_000_000
    const step = Math.floor(now / 30_000)
    const own = createTotpSecret()
    expect(findTotpStep(own, totpCode(own, step - 1), now)).toBe(step - 1)
    expect(findTotpStep(own, totpCode(own, step - 3), now)).toBeNull()
  })
})

describe("log files", () => {
  it("never hold the values of a failed query", async () => {
    const secret = "$argon2id$very-secret-hash"
    const failed = authDatabase()
      .insert(users)
      .values({ email: "UPPER@example.com", name: "Priya", passwordHash: secret })
    const error = await failed.then(
      () => null,
      (reason: unknown) => reason
    )
    expect(String(error)).toContain(secret)
    const logged = JSON.stringify(describeError(error))
    expect(logged).toContain("users_email_lowercase")
    for (const value of [secret, "UPPER@example.com", "Priya"])
      expect(logged).not.toContain(value)
  })
})

describe("production settings", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })
  const load = async (settings: Record<string, string>) => {
    vi.stubEnv("NODE_ENV", "production")
    vi.stubEnv("APP_URL", "https://erp.example.com")
    vi.stubEnv("REDIS_URL", "rediss://redis.internal:6379")
    vi.stubEnv("SMTP_URL", "smtps://user:pass@mail.example.com")
    for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value)
    vi.resetModules()
    return (await import("@/server/config")).getConfig()
  }
  it("accepts safe settings", async () => {
    expect((await load({})).APP_URL).toBe("https://erp.example.com")
  })
  it.each([
    ["APP_URL", "http://erp.example.com"],
    ["REDIS_URL", "memory"],
    ["SMTP_URL", "files"],
    ["TRUST_PROXY", "false"],
    ["ENCRYPTION_KEY", "c2hvcnQ="],
  ])("refuses to start with %s=%s", async (name, value) => {
    await expect(load({ [name]: value })).rejects.toThrow(name)
  })
})
