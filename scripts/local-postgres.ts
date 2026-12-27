import { spawnSync } from "node:child_process"
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import pg from "pg"

export { runMigrations } from "./run-migrations"

/** Fixed logins for development and tests only. Real servers use generated ones. */
export const LOCAL_LOGINS = {
  owner: { user: "keel_owner", password: "local-owner" },
  app: { user: "keel_app", password: "local-app" },
  auth: { user: "keel_auth", password: "local-auth" },
}

export type LocalPostgres = { port: number; stop: () => Promise<void> }

const SUPERUSER = { user: "postgres", password: "local-superuser" }

export function localUrl(
  login: keyof typeof LOCAL_LOGINS,
  port: number,
  database: string
) {
  const { user, password } = LOCAL_LOGINS[login]
  return `postgres://${user}:${password}@127.0.0.1:${port}/${database}`
}

/** Runs a real PostgreSQL from an npm package, so nothing has to be installed. */
export async function startLocalPostgres(
  directory: string,
  port: number
): Promise<LocalPostgres> {
  if (!existsSync(path.join(directory, "PG_VERSION"))) createCluster(directory)
  // Still running when an earlier start was closed suddenly.
  if (!(await isRunning(port))) {
    const log = `${directory}.log`
    runPostgres(
      "pg_ctl",
      "start",
      "-w",
      "-t",
      "120",
      "-D",
      directory,
      "-l",
      log,
      "-o",
      `-p ${port}`
    )
  }

  await asSuperuser(port, "postgres", async (client) => {
    for (const { user, password } of Object.values(LOCAL_LOGINS)) {
      const { rowCount } = await client.query(
        "select 1 from pg_roles where rolname = $1",
        [user]
      )
      if (!rowCount)
        await client.query(`create role ${user} login password '${password}'`)
    }
  })
  return {
    port,
    stop: async () => runPostgres("pg_ctl", "stop", "-w", "-m", "fast", "-D", directory),
  }
}

/** The programs come from the package for this computer's system. */
function runPostgres(program: "initdb" | "pg_ctl", ...args: string[]) {
  const wrapper = createRequire(import.meta.url).resolve("embedded-postgres")
  const system = process.platform === "win32" ? "windows" : process.platform
  const main = createRequire(wrapper).resolve(
    `@embedded-postgres/${system}-${process.arch}`
  )
  const file = path.resolve(path.dirname(main), "../native/bin", program)
  // The server keeps running after pg_ctl ends, so it must not hold on to our output.
  const { status, error } = spawnSync(file, args, { stdio: "ignore" })
  if (status !== 0)
    throw error ?? new Error(`${program} ${args[0]} stopped with code ${status}`)
}

function createCluster(directory: string) {
  mkdirSync(path.dirname(directory), { recursive: true })
  const passwordFile = `${directory}.password`
  writeFileSync(passwordFile, SUPERUSER.password)
  try {
    const login = [
      "--username",
      SUPERUSER.user,
      "--pwfile",
      passwordFile,
      "--auth",
      "scram-sha-256",
    ]
    runPostgres(
      "initdb",
      "-D",
      directory,
      ...login,
      "--encoding",
      "UTF8",
      "--locale",
      "C"
    )
  } finally {
    rmSync(passwordFile)
  }
  // Only this computer can connect.
  const settings = ["listen_addresses = '127.0.0.1'", "unix_socket_directories = ''"]
  appendFileSync(path.join(directory, "postgresql.conf"), `${settings.join("\n")}\n`)
}

async function isRunning(port: number): Promise<boolean> {
  try {
    await asSuperuser(port, "postgres", async () => {})
    return true
  } catch {
    return false
  }
}

export async function createDatabase(port: number, name: string, template?: string) {
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error(`Unsafe database name: ${name}`)
  await asSuperuser(port, "postgres", async (client) => {
    const { rowCount } = await client.query(
      "select 1 from pg_database where datname = $1",
      [name]
    )
    if (rowCount) return
    await client.query(
      `create database ${name} owner keel_owner ${template ? `template ${template}` : ""}`
    )
  })
}

export async function asSuperuser(
  port: number,
  database: string,
  work: (client: pg.Client) => Promise<void>
) {
  const client = new pg.Client({
    host: "127.0.0.1",
    port,
    database,
    ...SUPERUSER,
    connectionTimeoutMillis: 5_000,
  })
  await client.connect()
  try {
    await work(client)
  } finally {
    await client.end()
  }
}
