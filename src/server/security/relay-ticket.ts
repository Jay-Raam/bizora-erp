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

const signed = (content: object) => {
  const body = Buffer.from(JSON.stringify(content)).toString("base64url")
  return `${body}.${sign(null, Buffer.from(body), signingKey()).toString("base64url")}`
}

export type FileAction = "put" | "get" | "delete"
/** An upload of a large file on a slow phone starts late, so it gets a little longer. */
const FILE_LASTS = 5 * 60_000

/** Allows one thing with one file. Only the server decides who gets it. */
export const makeFileTicket = (action: FileAction, file: string, bytes = 0) =>
  signed({ action, file, bytes, until: Date.now() + FILE_LASTS })

/** Asks the relay to call the app at this moment. */
export const makeWakeTicket = (at: number) =>
  signed({ wake: at, until: Date.now() + LASTS })

/** Lets one person into the room of one organisation, within the next minute. */
export function makeRelayTicket(room: string, user: string): string {
  return signed({ room, user, until: Date.now() + LASTS })
}
