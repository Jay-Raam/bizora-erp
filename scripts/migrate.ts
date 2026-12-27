import { runMigrations } from "./run-migrations"

async function main() {
  const url = process.env.DATABASE_OWNER_URL
  if (!url) throw new Error("Set DATABASE_OWNER_URL first")
  await runMigrations(url)
  console.log("The database is up to date.")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
