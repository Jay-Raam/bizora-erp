import "server-only"
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server"
import { APP_NAME } from "@/shared/app"
import { getConfig } from "../../config"
import { authDatabase } from "../../db/client"
import { passkeys } from "../../db/schema"
import { AppError, isUniqueViolation, notFound } from "../../errors"
import { randomToken, sha256 } from "../../security/crypto"
import { limitRate } from "../../security/rate-limit"
import { requireRedis } from "../../security/redis"
import type { Client, Session } from "../../security/sessions"
import { queueEmail } from "../mail/outbox"
import { addSecurityEvent, getUser } from "./auth.repository"
import { enterWithPasskey } from "./auth.service"
import {
  deletePasskey,
  findPasskey,
  listPasskeys,
  notePasskeyUse,
} from "./passkeys.repository"
import { refuseDemo } from "../access/demo"

const MOST_PASSKEYS = 10
const ANSWER_WITHIN_SECONDS = 5 * 60

/** The address people use. A passkey made for it works nowhere else. */
function site() {
  const url = new URL(getConfig().APP_URL)
  return { origin: url.origin, id: url.hostname }
}

const registerKey = (sessionId: string) => `passkey:add:${sessionId}`
const signInKey = (token: string) => `passkey:in:${sha256(token).toString("base64url")}`

const keep = (key: string, challenge: string) =>
  requireRedis((redis) => redis.set(key, challenge, "EX", ANSWER_WITHIN_SECONDS))

/** A challenge is answered once. */
async function take(key: string): Promise<string> {
  const challenge = await requireRedis((redis) => redis.getdel(key))
  if (!challenge) throw new AppError("INVALID", "This took too long. Please start again.")
  return challenge
}

const refused = () => new AppError("INVALID", "The passkey did not work. Try again.")

function answerOf<Response extends { id: string }>(text: string): Response {
  try {
    const value = JSON.parse(text) as Response
    if (typeof value?.id === "string") return value
  } catch {
    // Said below, in words a person understands.
  }
  throw refused()
}

// ---------- Adding ----------

export async function startPasskey(session: Session): Promise<string> {
  const user = await getUser(session.userId)
  refuseDemo(user, "add a passkey")
  const existing = await listPasskeys(user.id)
  if (existing.length >= MOST_PASSKEYS)
    throw new AppError("CONFLICT", "Remove a passkey first. Ten is the most.")
  const options = await generateRegistrationOptions({
    rpName: APP_NAME,
    rpID: site().id,
    userName: user.email,
    userDisplayName: user.name,
    userID: new TextEncoder().encode(user.id),
    attestationType: "none",
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
    },
    excludeCredentials: existing.map((entry) => ({
      id: entry.credentialId,
      transports: entry.transports,
    })),
  })
  await keep(registerKey(session.id), options.challenge)
  return JSON.stringify(options)
}

export async function finishPasskey(
  session: Session,
  answer: string,
  name: string,
  client: Client
) {
  refuseDemo(await getUser(session.userId), "add a passkey")
  const expectedChallenge = await take(registerKey(session.id))
  const { origin, id } = site()
  const result = await verifyRegistrationResponse({
    response: answerOf<RegistrationResponseJSON>(answer),
    expectedChallenge,
    expectedOrigin: origin,
    expectedRPID: id,
    requireUserVerification: true,
  }).catch(() => {
    throw refused()
  })
  if (!result.verified) throw refused()
  const { credential } = result.registrationInfo
  const user = await getUser(session.userId)
  try {
    await authDatabase().transaction(async (tx) => {
      await tx.insert(passkeys).values({
        userId: user.id,
        credentialId: credential.id,
        publicKey: Buffer.from(credential.publicKey),
        counter: credential.counter,
        transports: credential.transports ?? [],
        name,
      })
      await addSecurityEvent(tx, user.id, "passkey-added", client)
      await queueEmail(tx, { kind: "passkey-added", to: user.email })
    })
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    throw new AppError("CONFLICT", "This passkey is already there.")
  }
}

export async function removePasskey(session: Session, id: string, client: Client) {
  if (!(await deletePasskey(session.userId, id))) throw notFound("The passkey")
  await addSecurityEvent(authDatabase(), session.userId, "passkey-removed", client)
}

// ---------- Signing in ----------

/** The device offers its own passkeys, so no email is asked and none is given away. */
export async function startPasskeySignIn(client: Client) {
  await limitRate("signInIp", client.ip ?? "unknown")
  const options = await generateAuthenticationOptions({
    rpID: site().id,
    userVerification: "required",
  })
  const token = randomToken()
  await keep(signInKey(token), options.challenge)
  return { token, options: JSON.stringify(options) }
}

export async function finishPasskeySignIn(
  token: string | undefined,
  answer: string,
  client: Client
): Promise<string> {
  await limitRate("signInIp", client.ip ?? "unknown")
  if (!token) throw refused()
  const expectedChallenge = await take(signInKey(token))
  const response = answerOf<AuthenticationResponseJSON>(answer)
  const found = await findPasskey(response.id)
  if (!found) throw refused()
  const { origin, id } = site()
  const result = await verifyAuthenticationResponse({
    response,
    expectedChallenge,
    expectedOrigin: origin,
    expectedRPID: id,
    credential: {
      id: found.credentialId,
      publicKey: new Uint8Array(found.publicKey),
      counter: found.counter,
      transports: found.transports,
    },
    requireUserVerification: true,
  }).catch(() => {
    throw refused()
  })
  if (!result.verified) throw refused()
  await notePasskeyUse(found.id, result.authenticationInfo.newCounter)
  return enterWithPasskey(found.userId, client)
}
