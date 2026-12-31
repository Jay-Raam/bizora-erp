import "server-only"
import { createPrivateKey, createPublicKey, hkdfSync, sign } from "node:crypto"
import { getConfig } from "../config"

/** What comes before the 32 bytes of an Ed25519 key in the format that Node reads. */
const PKCS8 = Buffer.from("302e020100300506032b657004220420", "hex")
const LASTS = 60_000

/** Made from the master key, so there is no other secret to keep or to copy anywhere. */
const signingKey = () =>
  createPrivateKey({
    key: Buffer.concat([
      PKCS8,
      Buffer.from(hkdfSync("sha256", getConfig().ENCRYPTION_KEY, "", "keel:relay", 32)),
    ]),
    format: "der",
    type: "pkcs8",
  })

/** The half that the relay gets. It can check tickets with it, not make them. */
export const relayPublicKey = () =>
  createPublicKey(signingKey())
    .export({ format: "der", type: "spki" })
    .subarray(-32)
    .toString("base64url")

/** Lets one person into the room of one organisation, within the next minute. */
export function makeRelayTicket(room: string, user: string): string {
  const until = Date.now() + LASTS
  const body = Buffer.from(JSON.stringify({ room, user, until })).toString("base64url")
  return `${body}.${sign(null, Buffer.from(body), signingKey()).toString("base64url")}`
}
