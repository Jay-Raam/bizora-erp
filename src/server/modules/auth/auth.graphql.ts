import "server-only"
import { z } from "zod"
import {
  codeSchema,
  emailSchema,
  passwordSchema,
  registerSchema,
} from "@/shared/auth/auth.schema"
import { notFound } from "../../errors"
import { companySchema } from "@/shared/onboarding/company.schema"
import { allow } from "../../graphql/access-rules"
import { builder, check, CompanyInput } from "../../graphql/builder"
import { signedIn, type ApiContext } from "../../graphql/context"
import { SESSION_COOKIE, STEP_COOKIE } from "../../http/cookies"
import { endAllSessions, endSession, listSessions } from "../../security/sessions"
import { countRecoveryCodes, getUser, listSecurityEvents } from "./auth.repository"
import * as auth from "./auth.service"
import { listPasskeys } from "./passkeys.repository"
import * as passkeys from "./passkeys.service"

const passwordInput = z
  .string()
  .min(1, "Enter your password.")
  .max(128, "That password is too long.")
const secondStepCode = z
  .string()
  .trim()
  .min(6, "Enter the full code.")
  .max(20, "That code is too long.")

function enter({ cookies }: ApiContext, sessionToken: string) {
  cookies.set(SESSION_COOKIE, sessionToken)
  cookies.clear(STEP_COOKIE)
}

/** Returns true when the authenticator app is still needed. */
function continueSignIn(context: ApiContext, result: auth.SignInResult): boolean {
  if ("sessionToken" in result) {
    enter(context, result.sessionToken)
    return false
  }
  context.cookies.set(STEP_COOKIE, result.secondStepPass)
  return true
}

// ---------- Sign in and register ----------

builder.mutationFields((t) => ({
  requestSignInCode: t.boolean({
    extensions: allow("anyone"),
    args: { email: t.arg.string({ required: true }) },
    resolve: async (_, { email }, context) => {
      context.cookies.set(
        STEP_COOKIE,
        await auth.requestSignInCode(check(emailSchema, email), context.client)
      )
      return true
    },
  }),
  signInWithCode: t.boolean({
    description: "Returns true when the authenticator app is still needed.",
    extensions: allow("anyone"),
    args: { code: t.arg.string({ required: true }) },
    resolve: async (_, { code }, context) =>
      continueSignIn(
        context,
        await auth.signInWithCode(
          context.cookies.get(STEP_COOKIE),
          check(codeSchema, code),
          context.client
        )
      ),
  }),
  signInWithPassword: t.boolean({
    description: "Returns true when the authenticator app is still needed.",
    extensions: allow("anyone"),
    args: {
      email: t.arg.string({ required: true }),
      password: t.arg.string({ required: true }),
    },
    resolve: async (_, { email, password }, context) =>
      continueSignIn(
        context,
        await auth.signInWithPassword(
          check(emailSchema, email),
          check(passwordInput, password),
          context.client
        )
      ),
  }),
  finishSecondStep: t.boolean({
    extensions: allow("anyone"),
    args: { code: t.arg.string({ required: true }) },
    resolve: async (_, { code }, context) => {
      const pass = context.cookies.get(STEP_COOKIE)
      enter(
        context,
        await auth.finishSecondStep(pass, check(secondStepCode, code), context.client)
      )
      return true
    },
  }),
  requestRegistration: t.boolean({
    extensions: allow("anyone"),
    args: {
      name: t.arg.string({ required: true }),
      email: t.arg.string({ required: true }),
      password: t.arg.string({ required: true }),
      company: t.arg({
        type: CompanyInput,
        description: "Left out by people who were invited.",
      }),
    },
    resolve: async (_, { company, ...form }, context) => {
      const challenge = await auth.requestRegistration(
        check(registerSchema, form),
        company ? check(companySchema, company) : null,
        context.client
      )
      context.cookies.set(STEP_COOKIE, challenge)
      return true
    },
  }),
  finishRegistration: t.boolean({
    description:
      "Returns true when a company now waits for approval, so there is no session.",
    extensions: allow("anyone"),
    args: { code: t.arg.string({ required: true }) },
    resolve: async (_, { code }, context) => {
      const challenge = context.cookies.get(STEP_COOKIE)
      const result = await auth.finishRegistration(
        challenge,
        check(codeSchema, code),
        context.client
      )
      if ("waiting" in result) {
        context.cookies.clear(STEP_COOKIE)
        return true
      }
      enter(context, result.sessionToken)
      return false
    },
  }),
  requestPasswordReset: t.boolean({
    extensions: allow("anyone"),
    args: { email: t.arg.string({ required: true }) },
    resolve: async (_, { email }, context) => {
      const challenge = await auth.requestPasswordReset(
        check(emailSchema, email),
        context.client
      )
      context.cookies.set(STEP_COOKIE, challenge)
      return true
    },
  }),
  checkResetCode: t.boolean({
    extensions: allow("anyone"),
    args: { code: t.arg.string({ required: true }) },
    resolve: async (_, { code }, context) => {
      const challenge = context.cookies.get(STEP_COOKIE)
      const pass = await auth.checkResetCode(
        challenge,
        check(codeSchema, code),
        context.client
      )
      context.cookies.set(STEP_COOKIE, pass)
      return true
    },
  }),
  setNewPassword: t.boolean({
    extensions: allow("anyone"),
    args: { password: t.arg.string({ required: true }) },
    resolve: async (_, { password }, context) => {
      const pass = context.cookies.get(STEP_COOKIE)
      await auth.setNewPassword(pass, check(passwordSchema, password), context.client)
      context.cookies.clear(STEP_COOKIE)
      context.cookies.clear(SESSION_COOKIE)
      return true
    },
  }),
}))

// ---------- Passkeys ----------

const passkeyAnswer = z.string().min(20).max(20_000)

const MyPasskey = builder
  .objectRef<Awaited<ReturnType<typeof listPasskeys>>[number]>("MyPasskey")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      name: t.exposeString("name"),
      createdAt: t.expose("createdAt", { type: "DateTime" }),
      lastUsedAt: t.expose("lastUsedAt", { type: "DateTime", nullable: true }),
    }),
  })

builder.queryFields((t) => ({
  myPasskeys: t.field({
    type: [MyPasskey],
    extensions: allow("signed-in"),
    resolve: (_, _args, context) => listPasskeys(signedIn(context).userId),
  }),
}))

builder.mutationFields((t) => ({
  startPasskeySignIn: t.string({
    description: "Returns what the browser needs to ask for a passkey.",
    extensions: allow("anyone"),
    resolve: async (_, _args, context) => {
      const { token, options } = await passkeys.startPasskeySignIn(context.client)
      context.cookies.set(STEP_COOKIE, token)
      return options
    },
  }),
  finishPasskeySignIn: t.boolean({
    extensions: allow("anyone"),
    args: { answer: t.arg.string({ required: true }) },
    resolve: async (_, { answer }, context) => {
      enter(
        context,
        await passkeys.finishPasskeySignIn(
          context.cookies.get(STEP_COOKIE),
          check(passkeyAnswer, answer),
          context.client
        )
      )
      return true
    },
  }),
  startPasskey: t.string({
    extensions: allow("signed-in", { proof: true }),
    resolve: (_, _args, context) => passkeys.startPasskey(signedIn(context)),
  }),
  finishPasskey: t.boolean({
    extensions: allow("signed-in", { proof: true }),
    args: {
      answer: t.arg.string({ required: true }),
      name: t.arg.string({ required: true }),
    },
    resolve: async (_, { answer, name }, context) => {
      await passkeys.finishPasskey(
        signedIn(context),
        check(passkeyAnswer, answer),
        check(
          z.string().trim().min(2, "Give it a name.").max(60, "60 characters at most."),
          name
        ),
        context.client
      )
      return true
    },
  }),
  removePasskey: t.boolean({
    extensions: allow("signed-in", { proof: true }),
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_, { id }, context) => {
      await passkeys.removePasskey(signedIn(context), check(z.uuid(), id), context.client)
      return true
    },
  }),
}))

// ---------- My security ----------

const Me = builder
  .objectRef<{ name: string; email: string; mfaOn: boolean; recoveryCodesLeft: number }>(
    "Me"
  )
  .implement({
    fields: (t) => ({
      name: t.exposeString("name"),
      email: t.exposeString("email"),
      mfaOn: t.exposeBoolean("mfaOn"),
      recoveryCodesLeft: t.exposeInt("recoveryCodesLeft"),
    }),
  })

const MySession = builder
  .objectRef<{
    id: string
    device: string
    ip: string | null
    lastSeenAt: Date
    current: boolean
  }>("MySession")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      device: t.exposeString("device"),
      ip: t.exposeString("ip", { nullable: true }),
      lastSeenAt: t.expose("lastSeenAt", { type: "DateTime" }),
      current: t.exposeBoolean("current"),
    }),
  })

const MySecurityEvent = builder
  .objectRef<{ id: string; kind: string; at: Date; device: string; ip: string | null }>(
    "MySecurityEvent"
  )
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      kind: t.exposeString("kind"),
      at: t.expose("at", { type: "DateTime" }),
      device: t.exposeString("device"),
      ip: t.exposeString("ip", { nullable: true }),
    }),
  })

builder.queryFields((t) => ({
  me: t.field({
    type: Me,
    extensions: allow("signed-in"),
    resolve: async (_, _args, context) => {
      const user = await getUser(signedIn(context).userId)
      const mfaOn = user.mfaEnabledAt !== null
      const recoveryCodesLeft = mfaOn ? await countRecoveryCodes(user.id) : 0
      return { name: user.name, email: user.email, mfaOn, recoveryCodesLeft }
    },
  }),
  mySessions: t.field({
    type: [MySession],
    extensions: allow("signed-in"),
    resolve: async (_, _args, context) => {
      const { id, userId } = signedIn(context)
      const rows = await listSessions(userId)
      return rows.map((row) => ({
        ...row,
        device: auth.describeDevice(row.userAgent),
        current: row.id === id,
      }))
    },
  }),
  mySecurityEvents: t.field({
    type: [MySecurityEvent],
    extensions: allow("signed-in"),
    resolve: async (_, _args, context) => {
      const rows = await listSecurityEvents(signedIn(context).userId)
      return rows.map((row) => ({ ...row, device: auth.describeDevice(row.userAgent) }))
    },
  }),
}))

const MfaSetup = builder
  .objectRef<{ secret: string; uri: string }>("MfaSetup")
  .implement({
    fields: (t) => ({ secret: t.exposeString("secret"), uri: t.exposeString("uri") }),
  })

builder.mutationFields((t) => ({
  signOut: t.boolean({
    extensions: allow("signed-in"),
    resolve: async (_, _args, context) => {
      const { id, userId } = signedIn(context)
      await endSession(userId, id)
      context.cookies.clear(SESSION_COOKIE)
      return true
    },
  }),
  endMySession: t.boolean({
    extensions: allow("signed-in"),
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_, { id }, context) => {
      const ended = await endSession(signedIn(context).userId, check(z.uuid(), id))
      if (!ended) throw notFound("The device")
      return true
    },
  }),
  endMyOtherSessions: t.int({
    description: "Returns how many devices were signed out.",
    extensions: allow("signed-in"),
    resolve: (_, _args, context) => {
      const { id, userId } = signedIn(context)
      return endAllSessions(userId, id)
    },
  }),
  proveIdentity: t.boolean({
    description: "Takes the authenticator code, or the password when no app is set up.",
    extensions: allow("signed-in"),
    args: { answer: t.arg.string({ required: true }) },
    resolve: async (_, { answer }, context) => {
      await auth.proveIdentity(
        signedIn(context),
        check(passwordInput, answer),
        context.client
      )
      return true
    },
  }),
  requestProofCode: t.boolean({
    description: "Sends a code to the person's own email, instead of the password.",
    extensions: allow("signed-in"),
    resolve: async (_, _args, context) => {
      const challenge = await auth.requestProofCode(signedIn(context), context.client)
      context.cookies.set(STEP_COOKIE, challenge)
      return true
    },
  }),
  proveWithCode: t.boolean({
    extensions: allow("signed-in"),
    args: { code: t.arg.string({ required: true }) },
    resolve: async (_, { code }, context) => {
      await auth.proveWithCode(
        signedIn(context),
        context.cookies.get(STEP_COOKIE),
        check(codeSchema, code)
      )
      context.cookies.clear(STEP_COOKIE)
      return true
    },
  }),
  changePassword: t.boolean({
    // Asks for a code or the password unless that was given in the last minutes, so that
    // an unlocked computer is not enough to take an account.
    extensions: allow("signed-in", { proof: true }),
    args: { next: t.arg.string({ required: true }) },
    resolve: async (_, { next }, context) => {
      await auth.changePassword(
        signedIn(context),
        check(passwordSchema, next),
        context.client
      )
      return true
    },
  }),
  startMfaSetup: t.field({
    type: MfaSetup,
    extensions: allow("signed-in", { proof: true }),
    resolve: (_, _args, context) => auth.startMfaSetup(signedIn(context)),
  }),
  finishMfaSetup: t.stringList({
    description: "Returns the recovery codes. They cannot be read again.",
    extensions: allow("signed-in", { proof: true }),
    args: { code: t.arg.string({ required: true }) },
    resolve: (_, { code }, context) =>
      auth.finishMfaSetup(signedIn(context), check(codeSchema, code), context.client),
  }),
  turnOffMfa: t.boolean({
    extensions: allow("signed-in", { proof: true }),
    resolve: async (_, _args, context) => {
      await auth.turnOffMfa(signedIn(context), context.client)
      return true
    },
  }),
  renewRecoveryCodes: t.stringList({
    extensions: allow("signed-in", { proof: true }),
    resolve: (_, _args, context) =>
      auth.renewRecoveryCodes(signedIn(context), context.client),
  }),
}))
