import { randomBytes } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { parseEnv } from "node:util"
import { eq, inArray } from "drizzle-orm"
import pg from "pg"
import { getConfig } from "@/server/config"
import { authDatabase, closeDatabases } from "@/server/db/client"
import { users } from "@/server/db/schema"
import { inWorkspace } from "@/server/modules/access/workspace"
import { createUser, findUserByEmail } from "@/server/modules/auth/auth.repository"
import { recordHistory } from "@/server/modules/history/record"
import { removePerson } from "@/server/modules/team/team.service"
import { hashPassword } from "@/server/security/password"
import { closeRedis } from "@/server/security/redis"
import { endAllSessions, type Session } from "@/server/security/sessions"

/**
 * Hands the free demo over: `pnpm demo:own "Your name"`. The person of OWNER_EMAIL becomes the owner
 * of every sample company, and nobody can sign in as one of the sample people any more. Their names
 * stay in the history, because history never changes. It can be run again.
 */

const NOTES = ".env.demo"
const CLIENT = { ip: null, userAgent: "pnpm demo:own" }
const SAMPLE_PEOPLE = ["meena", "priya", "karthik", "divya"].map(
  (name) => `${name}@example.com`
)

/** Nobody ever learns this password, so only a code sent by email opens the account. */
const unknownPassword = () => hashPassword(randomBytes(32).toString("hex"))

async function main() {
  const { OWNER_EMAIL: email } = getConfig()
  if (!email) throw new Error("OWNER_EMAIL is empty")
  const name = process.argv[2] ?? email.split("@")[0]
  await createUser({ email, name, passwordHash: await unknownPassword() })
  const me = (await findUserByEmail(email))!
  const session: Session = {
    id: "",
    userId: me.id,
    mfaAt: null,
    provedAt: Date.now(),
  }

  const notes = readFileSync(NOTES, "utf8")
  const address = /postgres(ql)?:\/\/[^\s'"]+/.exec(parseEnv(notes).NEON_URL ?? "")?.[0]
  if (!address) throw new Error(`NEON_URL is missing in ${NOTES}`)
  const database = new pg.Client({
    connectionString: address
      .replace("-pooler.", ".")
      .replace("=require", "=verify-full"),
  })
  await database.connect()
  try {
    const { rows: companies } = await database.query<{ id: string; slug: string }>(
      "select id, slug from organisations order by id"
    )
    for (const { id, slug } of companies) {
      // The app itself has no way to make somebody an owner, so this needs the main login.
      const { rowCount: isNew } = await database.query(
        `insert into memberships (org_id, user_id, is_owner) values ($1, $2, true)
         on conflict (org_id, user_id) do update set is_owner = true where not memberships.is_owner`,
        [id, me.id]
      )
      const { rows: samples } = await database.query<{
        id: string
        name: string
        is_owner: boolean
      }>(
        `select u.id, u.name, m.is_owner from memberships m join users u on u.id = m.user_id
         where m.org_id = $1 and u.email = any($2)`,
        [id, SAMPLE_PEOPLE]
      )
      await inWorkspace(
        session,
        CLIENT,
        { organisation: slug },
        "team.delete",
        async (workspace) => {
          if (isNew)
            await recordHistory(workspace, {
              action: "team.roleGiven",
              entityType: "person",
              entityId: me.id,
              label: me.name,
              changes: [{ field: "Role", before: null, after: "Owner, all branches" }],
            })
          for (const person of samples) {
            if (!person.is_owner) await removePerson(workspace, person.id)
            else
              await recordHistory(workspace, {
                action: "team.removed",
                entityType: "person",
                entityId: person.id,
                label: person.name,
              })
          }
        }
      )
      await database.query(
        `delete from memberships m using users u
         where u.id = m.user_id and m.org_id = $1 and m.is_owner and u.email = any($2)`,
        [id, SAMPLE_PEOPLE]
      )
      console.log(`${slug}: you are the owner, ${samples.length} sample people removed`)
    }
  } finally {
    await database.end()
  }

  const closed = await authDatabase()
    .select({ id: users.id })
    .from(users)
    .where(inArray(users.email, SAMPLE_PEOPLE))
  for (const { id } of closed) {
    await authDatabase()
      .update(users)
      .set({ passwordHash: await unknownPassword() })
      .where(eq(users.id, id))
    await endAllSessions(id)
  }
  writeFileSync(
    NOTES,
    notes.replace(/\n*# Made by pnpm demo:setup.*\nSAMPLE_PASSWORD=.*\n?/, "\n")
  )
  console.log(
    `${closed.length} sample logins closed. Sign in as ${email} with an email code.`
  )
}

main()
  .then(() => Promise.all([closeDatabases(), closeRedis()]))
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
