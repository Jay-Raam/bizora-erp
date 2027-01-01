import { spawnSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { parseEnv } from "node:util"
import pg from "pg"
import { z } from "zod"
import { runMigrations } from "./run-migrations"

/**
 * Prepares the free demo: `pnpm demo:setup`. It makes the logins and tables in Neon, adds the sample
 * company to an empty database, and writes every setting for Vercel into one file. It can be run
 * again, for example after a new version changed the tables. Keys and passwords that exist stay.
 */

const INPUT = ".env.demo"
const OUTPUT = ".env.vercel"

/** Neon and Upstash copy a whole command, such as psql 'postgresql://...'. Only its address counts. */
const addressIn = (text: string) => /[a-z]+:\/\/[^\s'"]+/.exec(text)?.[0] ?? text

const inputSchema = z.object({
  SITE: z
    .string()
    .regex(/^https:\/\/[a-z0-9.-]+\/?$/, "such as https://keel-demo.vercel.app")
    .transform((site) => site.replace(/\/$/, "")),
  NEON_URL: z
    .string()
    .transform(addressIn)
    .pipe(z.string().regex(/^postgres(ql)?:\/\/.+@.+\/.+/, "starts with postgresql://")),
  REDIS_URL: z
    .string()
    // The command says "--tls" instead of "rediss". The app never connects without encryption.
    .transform((text) => addressIn(text).replace(/^redis:/, "rediss:"))
    .pipe(z.string().regex(/^rediss:\/\/.+@.+/, "starts with rediss://")),
  SMTP_LOGIN: z.string().min(3, "is empty"),
  SMTP_KEY: z.string().min(10, "is empty or too short"),
  MAIL_FROM_ADDRESS: z.email("is not an email address"),
  OWNER_EMAIL: z.email("is not an email address").toLowerCase(),
  LIVEKIT_URL: z.string().default(""),
  LIVEKIT_API_KEY: z.string().default(""),
  LIVEKIT_API_SECRET: z.string().default(""),
  SMTP_SERVER: z.string().default("smtp-relay.brevo.com:587"),
})

function readInput() {
  if (!existsSync(INPUT)) {
    copyFileSync("demo.env.example", INPUT)
    throw new Error(`I made the file ${INPUT}. Fill it in, save it and run this again.`)
  }
  const result = inputSchema.safeParse(parseEnv(readFileSync(INPUT, "utf8")))
  if (result.success) return result.data
  const problems = result.error.issues.map(
    (issue) => `  ${issue.path.join(".")} ${issue.message}`
  )
  throw new Error(`Something in ${INPUT} is missing or wrong:\n${problems.join("\n")}`)
}

const readOld = (file: string): Record<string, string | undefined> =>
  existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {}
const passwordIn = (url: string | undefined) => (url ? new URL(url).password : undefined)
const secret = () => randomBytes(24).toString("hex")

/** Neon has two addresses for one database. Only the pooled one suits many small copies of the app. */
function addressFor(owner: URL, login: string, password: string, pooled: boolean) {
  const url = new URL(owner)
  url.username = login
  url.password = password
  // Known to other programs, but not to ours.
  url.searchParams.delete("channel_binding")
  // What "require" means to our program today, in the word that will keep its meaning.
  if (url.searchParams.get("sslmode") === "require")
    url.searchParams.set("sslmode", "verify-full")
  const [first, ...rest] = url.hostname.replace("-pooler.", ".").split(".")
  const isNeon = url.hostname.endsWith(".neon.tech")
  url.hostname = [isNeon && pooled ? `${first}-pooler` : first, ...rest].join(".")
  return url.href
}

async function prepareLogins(ownerUrl: string, passwords: Record<string, string>) {
  const client = new pg.Client({
    connectionString: ownerUrl,
    connectionTimeoutMillis: 30_000,
  })
  await client.connect()
  try {
    const { rows } = await client.query<{ version: number; name: string }>(
      `select current_setting('server_version_num')::int as version, current_database() as name`
    )
    if (rows[0].version < 180_000)
      throw new Error(
        "The database has to be PostgreSQL 18. Make a new project in Neon with 18."
      )
    for (const [login, password] of Object.entries(passwords)) {
      const known = await client.query("select 1 from pg_roles where rolname = $1", [
        login,
      ])
      // The password is made of 0 to 9 and a to f, so it cannot end the text.
      if (!/^[0-9a-f]{32,}$/.test(password)) throw new Error("Unexpected password")
      await client.query(
        `${known.rowCount ? "alter" : "create"} role ${login} login password '${password}'`
      )
      await client.query(
        `grant connect on database "${rows[0].name.replaceAll('"', '""')}" to ${login}`
      )
      for (const [name, value] of [
        ["statement_timeout", "10s"],
        ["lock_timeout", "5s"],
        ["idle_in_transaction_session_timeout", "15s"],
      ])
        await client.query(`alter role ${login} set ${name} = '${value}'`)
      const { rows: rights } = await client.query<{ bad: boolean }>(
        `select rolsuper or rolbypassrls or rolcreaterole or pg_has_role(rolname, current_user, 'usage') as bad
         from pg_roles where rolname = $1`,
        [login]
      )
      if (rights[0].bad)
        throw new Error(
          `The login ${login} has too many rights, so the companies would not be apart.`
        )
    }
  } finally {
    await client.end()
  }
}

/** After `pnpm demo:own` the sample people are gone, and must not come back. */
async function isHandedOver(ownerUrl: string): Promise<boolean> {
  const client = new pg.Client({ connectionString: ownerUrl })
  await client.connect()
  try {
    const { rows } = await client.query<{ yes: boolean }>(
      `select exists (select 1 from organisations) and not exists (
         select 1 from memberships m join users u on u.id = m.user_id
         where u.email = 'meena@example.com') as yes`
    )
    return rows[0].yes
  } finally {
    await client.end()
  }
}

async function main() {
  const input = readInput()
  const old = readOld(OUTPUT)
  const owner = new URL(input.NEON_URL)
  const appPassword = passwordIn(old.DATABASE_URL) ?? secret()
  const authPassword = passwordIn(old.DATABASE_AUTH_URL) ?? secret()
  const ownerUrl = addressFor(
    owner,
    owner.username,
    decodeURIComponent(owner.password),
    false
  )
  const [smtpServer, smtpPort] = input.SMTP_SERVER.split(":")
  const smtp = new URL(`${smtpPort === "465" ? "smtps" : "smtp"}://${input.SMTP_SERVER}`)
  smtp.username = encodeURIComponent(input.SMTP_LOGIN)
  smtp.password = encodeURIComponent(input.SMTP_KEY)
  if (!smtpServer) throw new Error("SMTP_SERVER is empty")

  const settings = {
    APP_URL: input.SITE,
    DATABASE_URL: addressFor(owner, "keel_app", appPassword, true),
    DATABASE_AUTH_URL: addressFor(owner, "keel_auth", authPassword, true),
    REDIS_URL: input.REDIS_URL,
    ENCRYPTION_KEY: old.ENCRYPTION_KEY ?? randomBytes(32).toString("base64"),
    TRUST_PROXY: "true",
    SMTP_URL: smtp.href,
    MAIL_FROM: `Bizora <${input.MAIL_FROM_ADDRESS}>`,
    REGISTRATION: "invited",
    OWNER_EMAIL: input.OWNER_EMAIL,
    CRON_SECRET: old.CRON_SECRET ?? secret(),
    // Only when there is an account for calls of several people. See scripts/livekit-keys.ts.
    ...(input.LIVEKIT_API_SECRET && {
      LIVEKIT_URL: input.LIVEKIT_URL,
      LIVEKIT_API_KEY: input.LIVEKIT_API_KEY,
      LIVEKIT_API_SECRET: input.LIVEKIT_API_SECRET,
    }),
  }
  // Before anything is made, so that a problem halfway cannot lose a password.
  writeFileSync(
    OUTPUT,
    `${Object.entries(settings)
      .map(([name, value]) => `${name}="${value}"`)
      .join("\n")}\n`,
    { mode: 0o600 }
  )

  console.log("1 of 3: logins")
  await prepareLogins(ownerUrl, { keel_app: appPassword, keel_auth: authPassword })
  console.log("2 of 3: tables")
  await runMigrations(ownerUrl)

  if (await isHandedOver(ownerUrl)) {
    console.log(`Ready. The companies are yours already, so no samples were added.`)
    return
  }
  console.log("3 of 3: the sample company. The first time takes some minutes.")
  const notes = readOld(INPUT)
  const samplePassword = notes.SAMPLE_PASSWORD ?? secret()
  if (!notes.SAMPLE_PASSWORD)
    writeFileSync(
      INPUT,
      `${readFileSync(INPUT, "utf8").trimEnd()}\n\n# Made by pnpm demo:setup. The sample people sign in with it, such as meena@example.com\nSAMPLE_PASSWORD=${samplePassword}\n`
    )
  const seed = spawnSync(
    process.execPath,
    ["node_modules/tsx/dist/cli.mjs", "--conditions=react-server", "scripts/seed.ts"],
    {
      stdio: ["ignore", "ignore", "inherit"],
      env: {
        ...process.env,
        ...settings,
        // Straight to the database, and nothing leaves this computer while the samples are made.
        DATABASE_URL: addressFor(owner, "keel_app", appPassword, false),
        DATABASE_AUTH_URL: addressFor(owner, "keel_auth", authPassword, false),
        REDIS_URL: "memory",
        SMTP_URL: "files",
        SAMPLE_PASSWORD: samplePassword,
      },
    }
  )
  if (seed.status !== 0) throw new Error("The sample company was not added")
  console.log(`
Ready. Two files on this computer now hold secrets. Never send them to anybody:
  ${OUTPUT}  every setting for Vercel. Import this file there
  ${INPUT}    at its end is the password of the sample people`)
}

main().catch((error) => {
  console.error((error as Error).message)
  process.exit(1)
})
