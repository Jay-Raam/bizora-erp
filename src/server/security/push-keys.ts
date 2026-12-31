import "server-only"
import { createECDH, hkdfSync } from "node:crypto"
import { getConfig } from "../config"

/**
 * Shows the makers of browsers that a notification comes from us. Made from the master key, so
 * there is no other secret to keep. Nearly every 32 bytes are a key of this curve; the next number
 * is tried otherwise.
 */
export function pushKeys(): { publicKey: string; privateKey: string } {
  for (let tries = 0; ; tries++) {
    const secret = Buffer.from(
      hkdfSync("sha256", getConfig().ENCRYPTION_KEY, "", `keel:push:${tries}`, 32)
    )
    const pair = createECDH("prime256v1")
    try {
      pair.setPrivateKey(secret)
    } catch {
      continue
    }
    return {
      publicKey: pair.getPublicKey().toString("base64url"),
      privateKey: secret.toString("base64url"),
    }
  }
}
