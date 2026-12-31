import { spawnSync } from "node:child_process"
import { relayPublicKey } from "@/server/security/relay-ticket"
import { getConfig } from "@/server/config"

/**
 * Puts the relay on Cloudflare: `pnpm relay:deploy`. Sign in once before with
 * `pnpm dlx wrangler login`. It needs no secret: the relay gets the address of the app and a
 * public key. The app then needs RELAY_URL, the address printed at the end with wss:// in front.
 * `pnpm relay:dev` runs it on this computer.
 */
const [command = "deploy", ...rest] = process.argv.slice(2)
const { status } = spawnSync(
  "pnpm",
  [
    ...["dlx", "wrangler@4", command, "--config", "relay/wrangler.jsonc"],
    ...["--var", `APP_URL:${new URL(getConfig().APP_URL).origin}`],
    ...["--var", `TICKET_KEY:${relayPublicKey()}`],
    ...rest,
  ],
  { stdio: "inherit", shell: process.platform === "win32" }
)
process.exit(status ?? 1)
