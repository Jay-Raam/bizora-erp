import { eq } from "drizzle-orm"
import { describe, expect, it } from "vitest"
import { getConfig } from "@/server/config"
import { authDatabase } from "@/server/db/client"
import { sessions } from "@/server/db/schema"
import { getRedis } from "@/server/security/redis"
import {
  Browser,
  clearLimits,
  createOrganisation,
  forgetProof,
  INVITE,
  lastCode,
  lastEmail,
  newEmail,
  otherCode,
  PASSWORD,
  register,
  superuser,
  turnOnMfa,
} from "./browser"
import { currentStep, totpCode } from "@/server/security/totp"

const ASK_CODE = `mutation($email: String!) { requestSignInCode(email: $email) }`
const USE_CODE = `mutation($code: String!) { signInWithCode(code: $code) }`
const PASSWORD_SIGN_IN = `mutation($email: String!, $password: String!) { signInWithPassword(email: $email, password: $password) }`
const SECOND_STEP = `mutation($code: String!) { finishSecondStep(code: $code) }`
const ASK_RESET = `mutation($email: String!) { requestPasswordReset(email: $email) }`
const CHECK_RESET = `mutation($code: String!) { checkResetCode(code: $code) }`
const SET_PASSWORD = `mutation($password: String!) { setNewPassword(password: $password) }`
const ME = `query { me { email } }`

describe("requests from other websites", () => {
  it.each([
    ["another origin", { origin: "https://evil.example" }],
    ["no origin", { origin: null }],
    ["a cross-site request", { "sec-fetch-site": "cross-site" }],
    ["a missing app header", { "x-keel-request": null }],
  ])("refuses %s, even with a valid session", async (_, headers) => {
    const { browser } = await register()
    const reply = await browser.send(ME, {}, headers)
    expect(reply).toMatchObject({ status: 403, error: { code: "NOT_ALLOWED" } })
  })
})

describe("the session cookie", () => {
  it("cannot be read by JavaScript and is not stored as it is", async () => {
    const { browser, id } = await register()
    const token = browser.cookies.get("keel-session")!
    expect(
      browser.setCookies.find((cookie) => cookie.startsWith("keel-session"))
    ).toMatch(/HttpOnly; SameSite=Lax/)
    const [row] = await authDatabase()
      .select()
      .from(sessions)
      .where(eq(sessions.userId, id))
    expect(row.tokenHash.toString("base64url")).not.toBe(token)
    const redis = await getRedis()
    expect((await redis.keys("*")).join()).not.toContain(token)
  })
  it("stops working at once when signed out, even if someone copied it", async () => {
    const { browser } = await register()
    await browser.do(ME)
    const thief = new Browser()
    thief.cookies.set("keel-session", browser.cookies.get("keel-session")!)
    await thief.do(ME)
    await browser.do(`mutation { signOut }`)
    expect((await thief.send(ME)).error?.code).toBe("NOT_SIGNED_IN")
  })
  it("refuses a made-up token", async () => {
    const browser = new Browser()
    browser.cookies.set("keel-session", "x".repeat(43))
    expect((await browser.send(ME)).error?.code).toBe("NOT_SIGNED_IN")
  })
})

describe("email codes", () => {
  it("signs in, once only", async () => {
    const { email } = await register()
    const browser = new Browser()
    await browser.do(ASK_CODE, { email })
    const code = await lastCode(email)
    const step = browser.cookies.get("keel-step")!
    expect(await browser.do(USE_CODE, { code })).toBe(false)
    expect(await browser.do<{ email: string }>(ME)).toEqual({ email })

    const again = new Browser()
    again.cookies.set("keel-step", step)
    expect((await again.send(USE_CODE, { code })).error?.code).toBe("INVALID")
  })
  it("lets only one of several simultaneous requests in", async () => {
    const { email } = await register()
    const browser = new Browser()
    await browser.do(ASK_CODE, { email })
    const code = await lastCode(email)
    const tabs = Array.from({ length: 4 }, () => {
      const tab = new Browser()
      tab.cookies.set("keel-step", browser.cookies.get("keel-step")!)
      return tab
    })
    const replies = await Promise.all(tabs.map((tab) => tab.send(USE_CODE, { code })))
    expect(replies.filter((reply) => !reply.error)).toHaveLength(1)
  })
  it("cancels the code after 5 wrong tries", async () => {
    const { email } = await register()
    const browser = new Browser()
    await browser.do(ASK_CODE, { email })
    const code = await lastCode(email)
    for (let tries = 0; tries < 5; tries++) {
      expect((await browser.send(USE_CODE, { code: otherCode(code) })).error?.code).toBe(
        "INVALID"
      )
    }
    expect((await browser.send(USE_CODE, { code })).error?.code).toBe("INVALID")
  })
  it("works only in the browser that asked", async () => {
    const { email } = await register()
    await new Browser().do(ASK_CODE, { email })
    const code = await lastCode(email)
    expect((await new Browser().send(USE_CODE, { code })).error?.code).toBe("INVALID")
  })
  it("does not work for a different job", async () => {
    const { email } = await register()
    const browser = new Browser()
    await browser.do(ASK_CODE, { email })
    const code = await lastCode(email)
    expect((await browser.send(CHECK_RESET, { code })).error?.code).toBe("INVALID")
  })
  it("cannot be asked for again within a minute", async () => {
    const { email } = await register()
    await new Browser().do(ASK_CODE, { email })
    expect((await new Browser().send(ASK_CODE, { email })).error?.code).toBe(
      "TOO_MANY_REQUESTS"
    )
  })
  it("answers the same whether or not the account exists", async () => {
    const { email } = await register()
    const known = await new Browser().send(ASK_CODE, { email })
    const unknown = await new Browser().send(ASK_CODE, { email: newEmail("nobody") })
    expect(unknown).toEqual(known)
    const knownReset = await new Browser().send(ASK_RESET, { email })
    expect(await new Browser().send(ASK_RESET, { email: newEmail("nobody") })).toEqual(
      knownReset
    )
  })
  it("is never stored in a readable form", async () => {
    const { email } = await register()
    await new Browser().do(ASK_CODE, { email })
    const code = await lastCode(email)
    const redis = await getRedis()
    const keys = await redis.keys("code:*")
    const values = await Promise.all(keys.map((key) => redis.get(key)))
    expect(values.join()).not.toContain(`"${code}"`)
  })
})

describe("registering", () => {
  it("does not reveal or change an existing account", async () => {
    const { email } = await register("First Owner")
    await clearLimits()
    const browser = new Browser()
    const reply = await browser.send(
      `mutation($email: String!) { requestRegistration(name: "Second", email: $email, password: "another password 1") }`,
      { email }
    )
    expect(reply.data).toEqual({ requestRegistration: true })
    const code = await lastCode(email)
    expect(
      (
        await browser.send(
          `mutation($code: String!) { finishRegistration(code: $code) }`,
          { code }
        )
      ).error?.code
    ).toBe("INVALID")
    await new Browser().do(PASSWORD_SIGN_IN, { email, password: PASSWORD })
  })
  it("creates no account until the code is entered", async () => {
    const email = newEmail()
    await new Browser().do(
      `mutation($email: String!) { requestRegistration(name: "Someone", email: $email, password: "a long password 1") }`,
      { email }
    )
    expect(
      (
        await new Browser().send(PASSWORD_SIGN_IN, {
          email,
          password: "a long password 1",
        })
      ).error?.code
    ).toBe("INVALID")
  })
  it("refuses weak passwords", async () => {
    const reply = await new Browser().send(
      `mutation { requestRegistration(name: "Someone", email: "someone@example.com", password: "short") }`
    )
    expect(reply.error).toMatchObject({ code: "INVALID", field: "password" })
  })
})

describe("passwords", () => {
  it("gives the same answer for a wrong password and an unknown email", async () => {
    const { email } = await register()
    const wrong = await new Browser().send(PASSWORD_SIGN_IN, {
      email,
      password: "wrong password 1",
    })
    const unknown = await new Browser().send(PASSWORD_SIGN_IN, {
      email: newEmail(),
      password: "wrong password 1",
    })
    expect(unknown).toEqual(wrong)
  })
  it("stops guessing, even from many addresses", async () => {
    const { email } = await register()
    for (let tries = 0; tries < 10; tries++) {
      await new Browser().send(PASSWORD_SIGN_IN, {
        email,
        password: `guess number ${tries}`,
      })
    }
    const reply = await new Browser().send(PASSWORD_SIGN_IN, {
      email,
      password: PASSWORD,
    })
    expect(reply.error?.code).toBe("TOO_MANY_REQUESTS")
  })
})

describe("forgot password", () => {
  it("changes the password, ends every session and does not sign in", async () => {
    const { browser: old, email } = await register()
    const browser = new Browser()
    await browser.do(ASK_RESET, { email })
    await browser.do(CHECK_RESET, { code: await lastCode(email) })
    const pass = browser.cookies.get("keel-step")!
    await browser.do(SET_PASSWORD, { password: "a brand new password" })

    expect((await old.send(ME)).error?.code).toBe("NOT_SIGNED_IN")
    expect((await browser.send(ME)).error?.code).toBe("NOT_SIGNED_IN")
    expect(
      (await new Browser().send(PASSWORD_SIGN_IN, { email, password: PASSWORD })).error
        ?.code
    ).toBe("INVALID")
    await new Browser().do(PASSWORD_SIGN_IN, { email, password: "a brand new password" })
    expect((await lastEmail(email))?.kind).toBe("password-changed")

    const again = new Browser()
    again.cookies.set("keel-step", pass)
    expect(
      (await again.send(SET_PASSWORD, { password: "one more password" })).error?.code
    ).toBe("INVALID")
  })
  it("cannot skip the code", async () => {
    const { email } = await register()
    const browser = new Browser()
    await browser.do(ASK_RESET, { email })
    expect(
      (await browser.send(SET_PASSWORD, { password: "a brand new password" })).error?.code
    ).toBe("INVALID")
  })
})

describe("the authenticator app", () => {
  it("is needed after a password and after an email code", async () => {
    const person = await register()
    const { secret } = await turnOnMfa(person)
    const browser = new Browser()
    expect(
      await browser.do(PASSWORD_SIGN_IN, { email: person.email, password: PASSWORD })
    ).toBe(true)
    expect((await browser.send(ME)).error?.code).toBe("NOT_SIGNED_IN")
    await browser.do(SECOND_STEP, { code: totpCode(secret, currentStep()) })
    await browser.do(ME)

    const byCode = new Browser()
    await byCode.do(ASK_CODE, { email: person.email })
    expect(await byCode.do(USE_CODE, { code: await lastCode(person.email) })).toBe(true)
    expect((await byCode.send(ME)).error?.code).toBe("NOT_SIGNED_IN")
  })
  it("refuses a code that was already used", async () => {
    const person = await register()
    const { secret } = await turnOnMfa(person)
    const code = totpCode(secret, currentStep())
    const first = new Browser()
    await first.do(PASSWORD_SIGN_IN, { email: person.email, password: PASSWORD })
    await first.do(SECOND_STEP, { code })
    const second = new Browser()
    await second.do(PASSWORD_SIGN_IN, { email: person.email, password: PASSWORD })
    expect((await second.send(SECOND_STEP, { code })).error?.code).toBe("INVALID")
  })
  it("accepts each recovery code once", async () => {
    const person = await register()
    const { recoveryCodes } = await turnOnMfa(person)
    const [code] = recoveryCodes
    const first = new Browser()
    await first.do(PASSWORD_SIGN_IN, { email: person.email, password: PASSWORD })
    await first.do(SECOND_STEP, { code: code.toLowerCase() })
    const second = new Browser()
    await second.do(PASSWORD_SIGN_IN, { email: person.email, password: PASSWORD })
    expect((await second.send(SECOND_STEP, { code })).error?.code).toBe("INVALID")
  })
  it("stops guessing", async () => {
    const person = await register()
    await turnOnMfa(person)
    const browser = new Browser()
    await browser.do(PASSWORD_SIGN_IN, { email: person.email, password: PASSWORD })
    const codes = Array.from({ length: 12 }, (_, index) => String(index).padStart(6, "0"))
    const replies = []
    for (const code of codes) replies.push(await browser.send(SECOND_STEP, { code }))
    expect(replies.at(-1)?.error?.code).toBe("TOO_MANY_REQUESTS")
  })
  it("stays on after a password reset", async () => {
    const person = await register()
    await turnOnMfa(person)
    const browser = new Browser()
    await browser.do(ASK_RESET, { email: person.email })
    await browser.do(CHECK_RESET, { code: await lastCode(person.email) })
    await browser.do(SET_PASSWORD, { password: "a brand new password" })
    expect(
      await browser.do(PASSWORD_SIGN_IN, {
        email: person.email,
        password: "a brand new password",
      })
    ).toBe(true)
  })
  it("cannot be turned off without proving who you are again", async () => {
    const person = await register()
    await turnOnMfa(person)
    await forgetProof(person)
    expect((await person.browser.send(`mutation { turnOffMfa }`)).error?.code).toBe(
      "PROOF_REQUIRED"
    )
    // The password alone is not enough for someone who has the app.
    const proof = `mutation($answer: String!) { proveIdentity(answer: $answer) }`
    expect((await person.browser.send(proof, { answer: PASSWORD })).error?.code).toBe(
      "INVALID"
    )
  })
})

describe("a server for one client", () => {
  const ask = (email: string) =>
    new Browser().send(
      `mutation($name: String!, $email: String!, $password: String!) { requestRegistration(name: $name, email: $email, password: $password) }`,
      { name: "Somebody", email, password: PASSWORD }
    )
  it("lets only the owner and invited people make an account", async () => {
    const place = await createOrganisation("By Invitation")
    const [owner, invited, cancelled, stranger] = [1, 2, 3, 4].map(() => newEmail())
    for (const email of [invited, cancelled])
      await place.owner.browser.do(INVITE, {
        at: place.at,
        email,
        roleId: place.roleId("Sales"),
        branchId: null,
      })
    await superuser((client) =>
      client.query(`update invites set cancelled_at = now() where email = $1`, [
        cancelled,
      ])
    )
    const config = getConfig()
    Object.assign(config, { REGISTRATION: "invited", OWNER_EMAIL: owner })
    try {
      expect((await ask(owner)).error).toBeUndefined()
      expect((await ask(invited)).error).toBeUndefined()
      for (const email of [cancelled, stranger])
        expect((await ask(email)).error).toMatchObject({
          code: "NOT_ALLOWED",
          field: "email",
        })
    } finally {
      Object.assign(config, { REGISTRATION: "open", OWNER_EMAIL: "" })
    }
  })
})

describe("changing the password", () => {
  const CHANGE = `mutation($next: String!) { changePassword(next: $next) }`
  const codeFor = async (browser: Browser, next: string) =>
    (await browser.send(CHANGE, { next })).error?.code

  it("refuses the password in use and the ones before it", async () => {
    const person = await register()
    const change = (next: string) => codeFor(person.browser, next)
    expect(await change(PASSWORD)).toBe("INVALID")
    expect(await change("the second password")).toBeUndefined()
    expect(await change("the second password")).toBe("INVALID")
    expect(await change(PASSWORD)).toBe("INVALID")
    for (const next of ["third", "fourth", "fifth", "sixth", "seventh"])
      expect(await change(`the ${next} password`)).toBeUndefined()
    // Five are remembered besides the present one, so the very first is free again.
    expect(await change(PASSWORD)).toBeUndefined()
  })

  it("asks who is there when that was not proved lately", async () => {
    const person = await register()
    await forgetProof(person)
    expect(await codeFor(person.browser, "the second password")).toBe("PROOF_REQUIRED")
  })

  const SEND_CODE = `mutation { requestProofCode }`
  const WITH_CODE = `mutation($code: String!) { proveWithCode(code: $code) }`

  it("goes on after a code from the person's own email", async () => {
    const person = await register()
    await forgetProof(person)
    await person.browser.do(SEND_CODE)
    const code = await lastCode(person.email)
    expect(await codeFor(person.browser, "the second password")).toBe("PROOF_REQUIRED")
    const wrong = await person.browser.send(WITH_CODE, { code: otherCode(code) })
    expect(wrong.error?.code).toBe("INVALID")
    await person.browser.do(WITH_CODE, { code })
    expect(await codeFor(person.browser, "the second password")).toBeUndefined()
    // Each code works once.
    await forgetProof(person)
    expect((await person.browser.send(WITH_CODE, { code })).error?.code).toBe("INVALID")
  })

  it("takes no code that was sent for something else or to somebody else", async () => {
    const [person, other] = [await register(), await register()]
    await forgetProof(person)
    await person.browser.do(
      `mutation($email: String!) { requestSignInCode(email: $email) }`,
      {
        email: person.email,
      }
    )
    const forSignIn = await lastCode(person.email)
    expect((await person.browser.send(WITH_CODE, { code: forSignIn })).error?.code).toBe(
      "INVALID"
    )
    await other.browser.do(SEND_CODE)
    const theirs = await lastCode(other.email)
    await person.browser.do(SEND_CODE)
    expect((await person.browser.send(WITH_CODE, { code: theirs })).error?.code).toBe(
      "INVALID"
    )
    expect((await new Browser().send(SEND_CODE)).error?.code).toBe("NOT_SIGNED_IN")
  })

  it("never lets an email take the place of the authenticator app", async () => {
    const person = await register()
    await person.browser.do(SEND_CODE)
    const code = await lastCode(person.email)
    await turnOnMfa(person)
    await forgetProof(person)
    expect((await person.browser.send(SEND_CODE)).error?.code).toBe("NOT_ALLOWED")
    expect((await person.browser.send(WITH_CODE, { code })).error?.code).toBe(
      "NOT_ALLOWED"
    )
    expect(await codeFor(person.browser, "the second password")).toBe("PROOF_REQUIRED")
  })
})
