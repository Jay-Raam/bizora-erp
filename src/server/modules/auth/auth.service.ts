import "server-only"
import { refuseDemo } from "../access/demo"
import type { CompanyValues } from "@/shared/onboarding/company.schema"
import { sql } from "drizzle-orm"
import { APP_NAME } from "@/shared/app"
import { getConfig } from "../../config"
import { authDatabase } from "../../db/client"
import { AppError } from "../../errors"
import {
  CODE_LASTS_SECONDS,
  createEmailCode,
  redeemEmailCode,
  wrongCode,
  type CodePurpose,
} from "../../security/email-codes"
import { givePass, readPass, spendPass } from "../../security/passes"
import { hashPassword, verifyPassword } from "../../security/password"
import { limitRate } from "../../security/rate-limit"
import {
  endAllSessions,
  markProved,
  startSession,
  type Client,
  type Session,
} from "../../security/sessions"
import { createTotpSecret, totpUri } from "../../security/totp"
import { queueEmail, type EmailMessage } from "../mail/outbox"
import {
  addSecurityEvent,
  createUser,
  findUserByEmail,
  getUser,
  replaceRecoveryCodes,
  updateUser,
  type User,
} from "./auth.repository"
import {
  checkNewAuthenticator,
  checkSecondStep,
  createRecoveryCodes,
  saveMfaSecret,
} from "./second-step"
import { keepOldPassword, oldPasswords } from "./password-history"
import { removeAllPasskeys } from "./passkeys.repository"
import { refuseWhileWaiting, submitRequest } from "../requests/requests.service"

/** Either the person is in, or the authenticator app is still to come. */
export type SignInResult = { sessionToken: string } | { secondStepPass: string }

const NO_IP = "unknown"

// ---------- Sign in ----------

export async function signInWithPassword(
  email: string,
  password: string,
  client: Client
): Promise<SignInResult> {
  await limitRate("signInIp", client.ip ?? NO_IP)
  await limitRate("passwordForEmail", email)
  const user = await findUserByEmail(email)
  const matches = await verifyPassword(password, user?.passwordHash)
  if (!user || !matches)
    throw new AppError("INVALID", "The email or password is wrong.", "password")
  return afterFirstStep(user, client)
}

export const requestSignInCode = (email: string, client: Client) =>
  sendCode("sign-in", email, client)

export async function signInWithCode(
  challenge: string | undefined,
  code: string,
  client: Client
): Promise<SignInResult> {
  await limitRate("signInIp", client.ip ?? NO_IP)
  const { email } = await redeemEmailCode("sign-in", challenge, code)
  const user = await findUserByEmail(email)
  if (!user) throw wrongCode()
  return afterFirstStep(user, client)
}

async function afterFirstStep(user: User, client: Client): Promise<SignInResult> {
  if (user.mfaEnabledAt) return { secondStepPass: await givePass("second-step", user.id) }
  return { sessionToken: await enter(user.id, false, client) }
}

export async function finishSecondStep(
  pass: string | undefined,
  code: string,
  client: Client
) {
  await limitRate("signInIp", client.ip ?? NO_IP)
  const userId = await readPass("second-step", pass)
  await checkSecondStep(await getUser(userId), code, client)
  await spendPass("second-step", pass!)
  return enter(userId, true, client)
}

/** A passkey is something one has, opened by a fingerprint or PIN: both steps at once. */
export const enterWithPasskey = (userId: string, client: Client) =>
  enter(userId, true, client)

async function enter(userId: string, usedMfa: boolean, client: Client): Promise<string> {
  // Every way of signing in ends here, after the password or code was right.
  await refuseWhileWaiting(userId)
  await addSecurityEvent(authDatabase(), userId, "signed-in", client)
  return startSession(userId, usedMfa, client)
}

// ---------- Register ----------

type PendingUser = { name: string; passwordHash: string; company?: CompanyValues }

/** A server for one client is on the open internet, but not everybody belongs there. */
async function checkMayRegister(email: string) {
  const { REGISTRATION, OWNER_EMAIL } = getConfig()
  if (REGISTRATION === "open" || email === OWNER_EMAIL) return
  const { rows } = await authDatabase().execute<{ invited: boolean }>(
    sql`select is_invited(${email}) as invited`
  )
  if (!rows[0].invited)
    throw new AppError(
      "NOT_ALLOWED",
      "Accounts here are only for invited people. Ask for an invite to this email address.",
      "email"
    )
}

/**
 * The account is created only after the code proves that the email is theirs. Anyone may ask for a
 * company, because nothing opens before it is approved.
 */
export async function requestRegistration(
  form: { name: string; email: string; password: string },
  company: CompanyValues | null,
  client: Client
) {
  await limitRate("signInIp", client.ip ?? NO_IP)
  if (!company) await checkMayRegister(form.email)
  const pending: PendingUser = {
    name: form.name,
    passwordHash: await hashPassword(form.password),
    ...(company && { company }),
  }
  return sendCode("register", form.email, client, pending)
}

/** Returns no session when a company was asked for, which has to be approved first. */
export async function finishRegistration(
  challenge: string | undefined,
  code: string,
  client: Client
): Promise<{ sessionToken: string } | { waiting: true }> {
  await limitRate("signInIp", client.ip ?? NO_IP)
  const { email, data } = await redeemEmailCode<PendingUser>("register", challenge, code)
  const { company, ...person } = data
  const user = await createUser({ email, ...person })
  // The email already had an account, and the message sent there said so.
  if (!user) throw wrongCode()
  await addSecurityEvent(authDatabase(), user.id, "registered", client)
  if (company) {
    await submitRequest(user.id, company)
    return { waiting: true }
  }
  return { sessionToken: await startSession(user.id, false, client) }
}

// ---------- Forgot password ----------

export const requestPasswordReset = (email: string, client: Client) =>
  sendCode("reset-password", email, client)

export async function checkResetCode(
  challenge: string | undefined,
  code: string,
  client: Client
): Promise<string> {
  await limitRate("signInIp", client.ip ?? NO_IP)
  const { email } = await redeemEmailCode("reset-password", challenge, code)
  const user = await findUserByEmail(email)
  if (!user) throw wrongCode()
  return givePass("new-password", user.id)
}

/** Does not sign the person in and leaves the authenticator app on. */
export async function setNewPassword(
  pass: string | undefined,
  password: string,
  client: Client
) {
  const userId = await readPass("new-password", pass)
  const user = await getUser(userId)
  // Before the pass is used up, so that another password can be typed at once.
  await refuseOldPassword(user, password)
  await spendPass("new-password", pass!)
  await savePassword(user, password, client)
  // Whoever got into the account may have added one of their own.
  await removeAllPasskeys(userId)
  await endAllSessions(userId)
}

/** The API asks who is there first, unless that was proved in the last minutes. */
export async function changePassword(session: Session, next: string, client: Client) {
  const user = await getUser(session.userId)
  await limitRate("passwordForEmail", user.email)
  await refuseOldPassword(user, next)
  await savePassword(user, next, client)
  await endAllSessions(user.id, session.id)
}

async function refuseOldPassword(user: User, password: string) {
  refuseDemo(user, "change the password")
  const hashes = [user.passwordHash, ...(await oldPasswords(user.id))]
  for (const hash of hashes) {
    if (await verifyPassword(password, hash))
      throw new AppError(
        "INVALID",
        "You used this password before. Choose a new one.",
        "password"
      )
  }
}

async function savePassword(user: User, password: string, client: Client) {
  const passwordHash = await hashPassword(password)
  await changeSecurity(user, "password-changed", client, { passwordHash })
  await keepOldPassword(user.id, user.passwordHash)
}

// ---------- Prove again ----------

/** Asked before sensitive actions. People with an authenticator app must use it. */
export async function proveIdentity(session: Session, answer: string, client: Client) {
  const user = await getUser(session.userId)
  if (user.mfaEnabledAt) {
    await checkSecondStep(user, answer, client)
    return markProved(session.id, true)
  }
  await limitRate("passwordForEmail", user.email)
  if (!(await verifyPassword(answer, user.passwordHash))) {
    throw new AppError("INVALID", "That password is wrong.", "answer")
  }
  await markProved(session.id, false)
}

/**
 * A code by email instead of the password, for somebody who does not know it any more. It opens as
 * much as signing in with a code does. An authenticator app is never skipped by it.
 */
export async function requestProofCode(session: Session, client: Client) {
  const user = await getUser(session.userId)
  refuseDemo(user, "get a code by email")
  needNoApp(user)
  return sendCode("prove", user.email, client)
}

export async function proveWithCode(
  session: Session,
  challenge: string | undefined,
  code: string
) {
  const user = await getUser(session.userId)
  needNoApp(user)
  const { email } = await redeemEmailCode("prove", challenge, code)
  // Asked for by somebody else in this browser, who has signed out since.
  if (email !== user.email) throw wrongCode()
  await markProved(session.id, false)
}

function needNoApp(user: User) {
  if (user.mfaEnabledAt)
    throw new AppError("NOT_ALLOWED", "Use the code from your authenticator app.")
}

// ---------- Authenticator app ----------

export async function startMfaSetup(session: Session) {
  const user = await getUser(session.userId)
  refuseDemo(user, "add an authenticator app")
  if (user.mfaEnabledAt)
    throw new AppError("CONFLICT", "Your authenticator app is already on.")
  const secret = createTotpSecret()
  await saveMfaSecret(user.id, secret)
  return { secret, uri: totpUri(secret, user.email, APP_NAME) }
}

/** Returns the recovery codes. They are shown once and cannot be read again. */
export async function finishMfaSetup(session: Session, code: string, client: Client) {
  const user = await getUser(session.userId)
  if (user.mfaEnabledAt)
    throw new AppError("CONFLICT", "Your authenticator app is already on.")
  await checkNewAuthenticator(user, code)
  const { codes, hashes } = createRecoveryCodes(user.id)
  await changeSecurity(user, "mfa-on", client, { mfaEnabledAt: new Date() }, hashes)
  await markProved(session.id, true)
  await endAllSessions(user.id, session.id)
  return codes
}

export async function turnOffMfa(session: Session, client: Client) {
  const user = await getUser(session.userId)
  if (!user.mfaEnabledAt) return
  await changeSecurity(
    user,
    "mfa-off",
    client,
    { mfaEnabledAt: null, mfaSecret: null },
    []
  )
}

export async function renewRecoveryCodes(session: Session, client: Client) {
  const user = await getUser(session.userId)
  if (!user.mfaEnabledAt)
    throw new AppError("INVALID", "Turn on the authenticator app first.")
  const { codes, hashes } = createRecoveryCodes(user.id)
  await authDatabase().transaction(async (tx) => {
    await replaceRecoveryCodes(tx, user.id, hashes)
    await addSecurityEvent(tx, user.id, "recovery-codes-renewed", client)
  })
  return codes
}

// ---------- Shared steps ----------

async function sendCode(
  purpose: CodePurpose,
  email: string,
  client: Client,
  data?: object
) {
  const { challenge, code } = await createEmailCode(
    purpose,
    email,
    client.ip ?? NO_IP,
    data
  )
  const message: EmailMessage = {
    kind: "code",
    to: email,
    purpose,
    code,
  }
  await queueEmail(
    authDatabase(),
    message,
    new Date(Date.now() + CODE_LASTS_SECONDS * 1000)
  )
  return challenge
}

/** Saves the change, the event and the warning email together, or none of them. */
async function changeSecurity(
  user: User,
  event: EmailMessage["kind"] & ("password-changed" | "mfa-on" | "mfa-off"),
  client: Client,
  values: Parameters<typeof updateUser>[2],
  recoveryCodeHashes?: Buffer[]
) {
  await authDatabase().transaction(async (tx) => {
    await updateUser(tx, user.id, values)
    if (recoveryCodeHashes) await replaceRecoveryCodes(tx, user.id, recoveryCodeHashes)
    await addSecurityEvent(tx, user.id, event, client)
    await queueEmail(tx, { kind: event, to: user.email })
  })
}

export function describeDevice(userAgent: string | null): string {
  if (!userAgent) return "Unknown device"
  const find = (options: [RegExp, string][]) =>
    options.find(([pattern]) => pattern.test(userAgent))?.[1]
  const browser =
    find([
      [/Edg\//, "Edge"],
      [/OPR\//, "Opera"],
      [/Firefox\//, "Firefox"],
      [/Chrome\//, "Chrome"],
      [/Safari\//, "Safari"],
    ]) ?? "Unknown browser"
  const system = find([
    [/Android/, "Android"],
    [/iPhone|iPad/, "iPhone or iPad"],
    [/Windows/, "Windows"],
    [/Mac OS/, "Mac"],
    [/Linux/, "Linux"],
  ])
  return system ? `${browser} on ${system}` : browser
}
