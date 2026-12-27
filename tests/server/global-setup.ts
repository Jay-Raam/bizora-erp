import { createHash } from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import type { TestProject } from "vitest/node"
import {
  createDatabase,
  localUrl,
  runMigrations,
  startLocalPostgres,
} from "../../scripts/local-postgres"

const PORT = 5498

declare module "vitest" {
  interface ProvidedContext {
    port: number
    template: string
  }
}

/** Starts PostgreSQL once, and prepares one migrated database that every test file copies. */
export default async function setup(project: TestProject) {
  const server = await startLocalPostgres(".local/test-postgres", PORT)
  const migrations = readdirSync("drizzle")
    .filter((name) => name.endsWith(".sql"))
    .sort()
  const hash = createHash("sha256")
  for (const name of migrations) hash.update(readFileSync(`drizzle/${name}`))
  const template = `template_${hash.digest("hex").slice(0, 16)}`

  await createDatabase(PORT, template)
  await runMigrations(localUrl("owner", PORT, template))
  project.provide("port", PORT)
  project.provide("template", template)
  return () => server.stop()
}
