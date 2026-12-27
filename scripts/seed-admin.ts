import { eq } from "drizzle-orm"
import { authDatabase } from "@/server/db/client"
import { users } from "@/server/db/schema"
import { saveMfaSecret } from "@/server/modules/auth/second-step"
import { hashPassword } from "@/server/security/password"
import { closeDatabases } from "@/server/db/client"

/**
 * The platform admin of the database on this computer, for development and browser tests. Its
 * authenticator key is written here for everyone to read, so it is never made anywhere else.
 */
const EMAIL = "admin@example.com"
const AUTHENTICATOR_KEY = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"

async function main() {
  const host = new URL(process.env.DATABASE_AUTH_URL ?? "").hostname
  if (!["localhost", "127.0.0.1"].includes(host))
    throw new Error("The test admin is only for the database on this computer")
  const [existing] = await authDatabase()
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, EMAIL))
  if (existing) return
  const passwordHash = await hashPassword(
    process.env.SAMPLE_PASSWORD || "sample-password-only"
  )
  const [user] = await authDatabase()
    .insert(users)
    .values({ name: "Ada Admin", email: EMAIL, passwordHash })
    .returning()
  await saveMfaSecret(user.id, AUTHENTICATOR_KEY)
  await authDatabase()
    .update(users)
    .set({ mfaEnabledAt: new Date() })
    .where(eq(users.id, user.id))
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(closeDatabases)
