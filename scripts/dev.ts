import { spawn, type ChildProcess } from "node:child_process"
import { randomBytes } from "node:crypto"
import { existsSync, writeFileSync } from "node:fs"
import {
  createDatabase,
  localUrl,
  runMigrations,
  startLocalPostgres,
} from "./local-postgres"

/**
 * Starts everything needed to work on the app: database, sample data, background jobs, Next.js.
 * With --production it builds the app first and runs that, for browser tests.
 */

const POSTGRES_PORT = 5433
const ENV_FILE = ".env.local"

function writeEnvFile() {
  const settings = {
    APP_URL: "http://localhost:3000",
    DATABASE_URL: localUrl("app", POSTGRES_PORT, "keel"),
    DATABASE_AUTH_URL: localUrl("auth", POSTGRES_PORT, "keel"),
    REDIS_URL: "memory",
    ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    TRUST_PROXY: "false",
    SMTP_URL: "files",
    MAIL_FROM: '"Bizora <no-reply@example.com>"',
  }
  const lines = Object.entries(settings).map(([name, value]) => `${name}=${value}`)
  writeFileSync(ENV_FILE, `${lines.join("\n")}\n`)
  console.log(`Wrote ${ENV_FILE} with new random keys.`)
}

/**
 * Runs one of the installed tools with Node itself, so no shell is involved. They get no keyboard
 * input: on Windows, two programs listening to the same one block each other.
 */
function run(...args: string[]): ChildProcess {
  return spawn(process.execPath, args, { stdio: ["ignore", "inherit", "inherit"] })
}
const TSX = ["node_modules/tsx/dist/cli.mjs"]
const NEXT = "node_modules/next/dist/bin/next"
const SERVER_CODE = "--conditions=react-server"

const finished = (child: ChildProcess) =>
  new Promise<void>((resolve, reject) =>
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`Stopped with code ${code}`))
    )
  )

async function main() {
  const production = process.argv.includes("--production")
  if (!existsSync(ENV_FILE)) writeEnvFile()
  process.loadEnvFile(ENV_FILE)
  // Browser tests get their own database and port, so they never touch what you are working on.
  const database = production ? "keel_preview" : "keel"
  const port = production ? "3100" : "3000"
  process.env.APP_URL = `http://localhost:${port}`
  process.env.DATABASE_URL = localUrl("app", POSTGRES_PORT, database)
  process.env.DATABASE_AUTH_URL = localUrl("auth", POSTGRES_PORT, database)
  // Approves new companies here. See seed-admin.ts.
  process.env.OWNER_EMAIL ||= "admin@example.com"

  console.log("Starting PostgreSQL (the first time takes about a minute)...")
  const postgres = await startLocalPostgres(".local/postgres", POSTGRES_PORT)
  await createDatabase(POSTGRES_PORT, database)
  await runMigrations(localUrl("owner", POSTGRES_PORT, database))
  await finished(run(...TSX, SERVER_CODE, "scripts/seed.ts"))
  await finished(run(...TSX, SERVER_CODE, "scripts/seed-admin.ts"))

  if (production) await finished(run(NEXT, "build"))
  const children = [
    // Browser tests run the code as it was built, so nothing restarts while they run.
    run(
      ...TSX,
      ...(production ? [] : ["watch", "--clear-screen=false"]),
      SERVER_CODE,
      "src/jobs/index.ts"
    ),
    run(NEXT, production ? "start" : "dev", "--port", port),
  ]
  let stopping = false
  async function stop(code: number) {
    if (stopping) return
    stopping = true
    for (const child of children) child.kill()
    await postgres.stop()
    process.exit(code)
  }
  for (const child of children) child.on("exit", (code) => stop(code ?? 0))
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => stop(0))
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
