import { randomInt } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { parseEnv } from "node:util"
import { eq, sql } from "drizzle-orm"
import pg from "pg"
import { getConfig } from "@/server/config"
import { authDatabase, closeDatabases } from "@/server/db/client"
import { roles, users } from "@/server/db/schema"
import { inWorkspace } from "@/server/modules/access/workspace"
import { createUser, findUserByEmail } from "@/server/modules/auth/auth.repository"
import { giveRole } from "@/server/modules/team/team.service"
import { hashPassword } from "@/server/security/password"
import { closeRedis } from "@/server/security/redis"
import { endAllSessions, type Session } from "@/server/security/sessions"
import { AppError } from "@/server/errors"

/**
 * Two employees of the sample company that visitors of the demo can sign in as: `pnpm demo:people`.
 * One writes papers and sends them for approval, the other one approves. Shared logins cannot
 * change their password, send emails or attach files, see modules/access/demo.ts. Running it again
 * gives both a new password and signs everybody out of them.
 */

const NOTES = ".env.demo"
const COMPANY = "meenakshi-textiles"
const BRANCH = "chennai"
const CLIENT = { ip: null, userAgent: "pnpm demo:people" }
const PEOPLE = [
  { name: "Karthik S", email: "karthik@example.com", role: "Accountant" },
  { name: "Priya Raman", email: "priya@example.com", role: "Branch manager" },
]

/** Without letters and digits that look alike, because people type it. */
const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789"
const newPassword = () =>
  Array.from({ length: 4 }, () =>
    Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join("")
  ).join("-")

async function main() {
  const owner = await findUserByEmail(getConfig().OWNER_EMAIL)
  if (!owner) throw new Error("Run pnpm demo:own first")
  const session: Session = {
    id: "",
    userId: owner.id,
    mfaAt: Date.now(),
    provedAt: Date.now(),
  }
  const notes = readFileSync(NOTES, "utf8")
  const address = /postgres(ql)?:\/\/[^\s'"]+/.exec(parseEnv(notes).NEON_URL ?? "")?.[0]
  if (!address) throw new Error(`NEON_URL is missing in ${NOTES}`)

  const people = PEOPLE.map((person) => ({ ...person, password: newPassword() }))
  // Before anything changes, so that a problem halfway cannot lose a password.
  writeFileSync(
    NOTES,
    `${notes.replace(/\n*# Made by pnpm demo:people[\s\S]*?(?=\n\n|$)/, "").trimEnd()}

# Made by pnpm demo:people. The two demo logins and their passwords.
${people.map(({ email, password }) => `# ${email}   ${password}`).join("\n")}
`
  )

  const database = new pg.Client({
    connectionString: address
      .replace("-pooler.", ".")
      .replace("=require", "=verify-full"),
  })
  await database.connect()
  try {
    for (const { name, email, role, password } of people) {
      const passwordHash = await hashPassword(password)
      await createUser({ email, name, passwordHash })
      const user = (await findUserByEmail(email))!
      await authDatabase()
        .update(users)
        .set({ passwordHash, demo: true })
        .where(eq(users.id, user.id))
      await endAllSessions(user.id)
      // People join by an invite. These have no mailbox to answer one from.
      await database.query(
        `insert into memberships (org_id, user_id) select id, $1 from organisations where slug = $2
         on conflict (org_id, user_id) do nothing`,
        [user.id, COMPANY]
      )
      await inWorkspace(
        session,
        CLIENT,
        { organisation: COMPANY },
        "team.edit",
        async (workspace) => {
          const [found] = await workspace.tx
            .select({ id: roles.id })
            .from(roles)
            .where(eq(roles.name, role))
          const branch = workspace.access.branches.find((entry) => entry.slug === BRANCH)
          if (!found || !branch) throw new Error(`No ${role} or no branch ${BRANCH}`)
          // Already there when this ran before.
          await giveRole(workspace, {
            userId: user.id,
            roleId: found.id,
            branchId: branch.id,
          }).catch((error) => {
            if (!(error instanceof AppError && error.code === "CONFLICT")) throw error
          })
          await workspace.tx.execute(sql`select link_employees()`)
        }
      )
      console.log(`${email}: ${role} in ${BRANCH}`)
    }
  } finally {
    await database.end()
  }
  console.log(`Both passwords are at the end of ${NOTES}. Never commit that file.`)
}

main()
  .then(() => Promise.all([closeDatabases(), closeRedis()]))
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
