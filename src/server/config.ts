import "server-only"
import { z } from "zod"

const encryptionKey = z
  .string()
  .transform((value) => Buffer.from(value, "base64"))
  .refine((key) => key.length === 32, "must be 32 bytes written in base64")

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    /** The address people type, such as https://erp.example.com. Requests from elsewhere are refused. */
    APP_URL: z.url(),
    DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//),
    DATABASE_AUTH_URL: z.string().regex(/^postgres(ql)?:\/\//),
    /** "memory" is a stand-in for development and tests. */
    REDIS_URL: z.union([z.literal("memory"), z.string().regex(/^rediss?:\/\//)]),
    ENCRYPTION_KEY: encryptionKey,
    /** Set to true only when Nginx sits in front and sets X-Real-IP. */
    TRUST_PROXY: z.stringbool().default(false),
    /** "files" saves emails in .local/mail and sends nothing. */
    SMTP_URL: z.union([z.literal("files"), z.string().regex(/^smtps?:\/\//)]),
    MAIL_FROM: z.string().min(3),
    /** "invited" lets only OWNER_EMAIL and people with an invite make an account. */
    REGISTRATION: z.enum(["open", "invited"]).default("open"),
    OWNER_EMAIL: z.string().trim().toLowerCase().default(""),
    /** Vercel sends it with its daily call to /api/cron. Empty where the job process runs. */
    CRON_SECRET: z.string().default(""),
    /** For calls of several people. Without them there are only calls between two. */
    LIVEKIT_URL: z
      .union([z.literal(""), z.string().regex(/^wss?:\/\/[^/\s;,]+$/)])
      .default(""),
    LIVEKIT_API_KEY: z.string().default(""),
    LIVEKIT_API_SECRET: z.string().default(""),
  })
  .superRefine((env, context) => {
    if (env.NODE_ENV !== "production") return
    const refuse = (path: string, message: string) =>
      context.addIssue({ code: "custom", path: [path], message })
    const isLocal = ["localhost", "127.0.0.1"].includes(new URL(env.APP_URL).hostname)
    if (!env.APP_URL.startsWith("https://") && !isLocal)
      refuse("APP_URL", "must use https")
    if (isLocal) return
    if (env.REDIS_URL === "memory") refuse("REDIS_URL", "must be a real Redis server")
    if (env.SMTP_URL === "files") refuse("SMTP_URL", "must be a real mail server")
    if (!env.TRUST_PROXY)
      refuse("TRUST_PROXY", "must be true, behind a proxy that sets X-Real-IP")
  })

/**
 * Vercel starts the app for requests and puts it to sleep in between. So nothing runs by itself
 * there, and several copies can be awake without knowing of each other. Vercel sets this variable.
 */
export const isServerless = () => process.env.VERCEL === "1"

export type Config = z.infer<typeof schema>

let config: Config | undefined

/** Read on first use, so the app can be built without secrets. */
export function getConfig(): Config {
  if (config) return config
  const result = schema.safeParse(process.env)
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `  ${issue.path.join(".")}: ${issue.message}`
    )
    throw new Error(`Settings are missing or wrong:\n${problems.join("\n")}`)
  }
  config = result.data
  return config
}
