import { randomBytes } from "node:crypto"
import { afterAll, beforeAll, inject } from "vitest"
import { closeDatabases } from "@/server/db/client"
import { closeRedis } from "@/server/security/redis"
import { asSuperuser, createDatabase, localUrl } from "../../scripts/local-postgres"

const database = `test_${randomBytes(6).toString("hex")}`
const port = inject("port")

Object.assign(process.env, {
  APP_URL: "http://localhost:3000",
  DATABASE_URL: localUrl("app", port, database),
  DATABASE_AUTH_URL: localUrl("auth", port, database),
  TEST_OWNER_URL: localUrl("owner", port, database),
  TEST_DATABASE: database,
  // Real Redis in GitHub Actions, a stand-in elsewhere.
  REDIS_URL: process.env.TEST_REDIS_URL ?? "memory",
  ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  TRUST_PROXY: "true",
  SMTP_URL: "files",
  MAIL_FROM: "Bizora <no-reply@example.com>",
  // One for each test file, because a real Redis counts the codes of all of them together.
  OWNER_EMAIL: `admin.${database}@example.com`,
})

beforeAll(() => createDatabase(port, database, inject("template")))
afterAll(async () => {
  await closeDatabases()
  await closeRedis()
  await asSuperuser(port, "postgres", async (client) => {
    await client.query(`drop database if exists ${database} with (force)`)
  })
})
