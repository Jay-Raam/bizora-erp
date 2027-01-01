/**
 * End-to-end encryption of the chat. Everything here runs on the person's own device, with the
 * cryptography that is built into the browser. The server only ever gets what comes out of it.
 *
 * - Each person has two key pairs: one to receive keys (ECDH) and one to sign with (ECDSA). Their
 *   devices make them, and hand them to each other sealed. A new device makes new ones.
 * - Each device has a key pair of its own, which never leaves it. A PIN, for whoever wants one, is
 *   like one more device whose private key is locked with that PIN.
 * - Each chat has a key of its own (AES-256). It is sealed once for every person in the chat, and
 *   once for the super admin. A new one is made whenever somebody joins, leaves or gets new keys.
 * - A message is encrypted with the key of the chat and signed by who wrote it.
 * - `context` names the place something belongs to. It cannot be opened in any other place.
 */

export type Bytes = Uint8Array<ArrayBuffer>
/** The two public keys of a person. They are not secret. */
export type PublicKeys = { exchangeKey: string; signingKey: string }
/** The private keys while the chat is open. The browser uses them but never hands them out. */
export type DeviceKeys = { exchange: CryptoKey; signing: CryptoKey }
/** A device of a person. Its private key stays in the browser, which only uses it. */
export type DeviceKey = { id: string; exchangeKey: string; exchange: CryptoKey }
/** What opens something that was sealed for its public half. */
export type Receiver = { exchange: CryptoKey; exchangeKey: string }
/** What the server keeps for somebody with a PIN. */
export type LockedKeys = { salt: string; proof: string; backup: string }

const CURVE = "P-256"
const EXCHANGE = { name: "ECDH", namedCurve: CURVE } as const
const SIGNING = { name: "ECDSA", namedCurve: CURVE } as const
const SIGNATURE = { name: "ECDSA", hash: "SHA-256" } as const
const POINT_BYTES = 65
const SIGNATURE_BYTES = 64
const IV_BYTES = 12
/** Makes each guess of a PIN slow. As OWASP advises for PBKDF2 with SHA-256. */
const ROUNDS = 600_000

const encode = (text: string): Bytes => new TextEncoder().encode(text) as Bytes
const decode = (bytes: BufferSource) => new TextDecoder().decode(bytes)
const random = (length: number): Bytes => crypto.getRandomValues(new Uint8Array(length))

export function toBase64(bytes: ArrayBuffer | Bytes): string {
  let text = ""
  for (const byte of new Uint8Array(bytes)) text += String.fromCharCode(byte)
  return btoa(text)
}

export function fromBase64(text: string): Bytes {
  const raw = atob(text)
  const bytes = new Uint8Array(raw.length)
  for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index)
  return bytes
}

function join(...parts: (ArrayBuffer | Bytes)[]): Bytes {
  const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0))
  let at = 0
  for (const part of parts) {
    whole.set(new Uint8Array(part), at)
    at += part.byteLength
  }
  return whole
}

async function deriveKey(secret: BufferSource, info: string): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", secret, "HKDF", false, [
    "deriveKey",
  ])
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: encode(info) },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  )
}

async function encryptWith(key: CryptoKey, plain: BufferSource, context: string) {
  const iv = random(IV_BYTES)
  const body = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encode(context) },
    key,
    plain
  )
  return join(iv, body)
}

async function decryptWith(key: CryptoKey, sealed: Bytes, context: string) {
  return crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: sealed.slice(0, IV_BYTES),
      additionalData: encode(context),
    },
    key,
    sealed.slice(IV_BYTES)
  )
}

/** Puts a signature in front. The context is signed too, so nothing can be moved elsewhere. */
async function sign(key: CryptoKey, body: Bytes, context: string): Promise<Bytes> {
  const signature = await crypto.subtle.sign(
    SIGNATURE,
    key,
    join(encode(`${context}\n`), body)
  )
  return join(signature, body)
}

async function readSigned(signingKey: string, signed: Bytes, context: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    fromBase64(signingKey),
    SIGNING,
    false,
    ["verify"]
  )
  const body = signed.slice(SIGNATURE_BYTES)
  const isGenuine = await crypto.subtle.verify(
    SIGNATURE,
    key,
    signed.slice(0, SIGNATURE_BYTES),
    join(encode(`${context}\n`), body)
  )
  if (!isGenuine) throw new Error("The signature is wrong")
  return body
}

// ---------- The keys of a person ----------

/** New keys. `secret` holds the private ones, only to be locked with `lockKeys` straight away. */
export async function makeKeys(): Promise<{ publicKeys: PublicKeys; secret: Bytes }> {
  const exchange = await crypto.subtle.generateKey(EXCHANGE, true, ["deriveBits"])
  const signing = await crypto.subtle.generateKey(SIGNING, true, ["sign", "verify"])
  const { subtle } = crypto
  return {
    publicKeys: {
      exchangeKey: toBase64(await subtle.exportKey("raw", exchange.publicKey)),
      signingKey: toBase64(await subtle.exportKey("raw", signing.publicKey)),
    },
    secret: encode(
      JSON.stringify({
        exchange: toBase64(await subtle.exportKey("pkcs8", exchange.privateKey)),
        signing: toBase64(await subtle.exportKey("pkcs8", signing.privateKey)),
      })
    ),
  }
}

/** For a browser that chats the first time. Not even the browser can read out the private half. */
export async function makeDeviceKey(): Promise<DeviceKey> {
  const pair = await crypto.subtle.generateKey(EXCHANGE, false, ["deriveBits"])
  const point = await crypto.subtle.exportKey("raw", pair.publicKey)
  return {
    id: crypto.randomUUID(),
    exchangeKey: toBase64(point),
    exchange: pair.privateKey,
  }
}

/** Ready for use, in a form the browser never hands out again. */
export async function readyKeys(secret: Bytes): Promise<DeviceKeys> {
  const { exchange, signing } = JSON.parse(decode(secret)) as Record<string, string>
  return {
    exchange: await crypto.subtle.importKey(
      "pkcs8",
      fromBase64(exchange),
      EXCHANGE,
      false,
      ["deriveBits"]
    ),
    signing: await crypto.subtle.importKey("pkcs8", fromBase64(signing), SIGNING, false, [
      "sign",
    ]),
  }
}

/**
 * One slow step makes two independent values from the PIN: `proof`, which shows the server that the
 * PIN is right, and the key of the lock, which never leaves the device.
 */
async function readPin(pin: string, salt: string) {
  const material = await crypto.subtle.importKey(
    "raw",
    encode(pin.normalize("NFKC")),
    "PBKDF2",
    false,
    ["deriveBits"]
  )
  const slow = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: fromBase64(salt), iterations: ROUNDS },
    material,
    256
  )
  const forProof = await crypto.subtle.importKey("raw", slow, "HKDF", false, [
    "deriveBits",
  ])
  const proof = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(),
      info: encode("chat pin proof"),
    },
    forProof,
    256
  )
  return { proof: toBase64(proof), lock: await deriveKey(slow, "chat pin lock") }
}

export const proveKnowing = async (pin: string, salt: string) =>
  (await readPin(pin, salt)).proof

export async function lockKeys(secret: Bytes, pin: string): Promise<LockedKeys> {
  const salt = toBase64(random(16))
  const { proof, lock } = await readPin(pin, salt)
  return { salt, proof, backup: toBase64(await encryptWith(lock, secret, "chat backup")) }
}

/** Throws when the PIN is wrong. */
export async function unlockKeys(
  { salt, backup }: Pick<LockedKeys, "salt" | "backup">,
  pin: string
): Promise<Bytes> {
  const { lock } = await readPin(pin, salt)
  return new Uint8Array(await decryptWith(lock, fromBase64(backup), "chat backup"))
}

// ---------- The key of a chat ----------

export const makeChatKey = () => random(32)

/** Seals something secret so that only the owner of `exchangeKey` can open it. */
export async function sealFor(
  secret: Bytes,
  exchangeKey: string,
  signing: CryptoKey,
  context: string
): Promise<string> {
  const once = await crypto.subtle.generateKey(EXCHANGE, false, ["deriveBits"])
  const receiver = await crypto.subtle.importKey(
    "raw",
    fromBase64(exchangeKey),
    EXCHANGE,
    false,
    []
  )
  const shared = await crypto.subtle.deriveBits(
    { name: "ECDH", public: receiver },
    once.privateKey,
    256
  )
  const point = await crypto.subtle.exportKey("raw", once.publicKey)
  const lock = await deriveKey(shared, `chat key ${toBase64(point)} ${exchangeKey}`)
  const body = join(point, await encryptWith(lock, secret, context))
  return toBase64(await sign(signing, body, context))
}

/** Throws when it is for somebody else, was changed, or was not sealed by the maker. */
export async function openSealed(
  sealed: string,
  mine: Receiver,
  makerSigningKey: string,
  context: string
): Promise<Bytes> {
  const body = await readSigned(makerSigningKey, fromBase64(sealed), context)
  const point = body.slice(0, POINT_BYTES)
  const sender = await crypto.subtle.importKey("raw", point, EXCHANGE, false, [])
  const shared = await crypto.subtle.deriveBits(
    { name: "ECDH", public: sender },
    mine.exchange,
    256
  )
  const lock = await deriveKey(shared, `chat key ${toBase64(point)} ${mine.exchangeKey}`)
  return new Uint8Array(await decryptWith(lock, body.slice(POINT_BYTES), context))
}

export const openChatKey = async (...sealed: Parameters<typeof openSealed>) =>
  readyChatKey(await openSealed(...sealed))

export const readyChatKey = (chatKey: Bytes) =>
  crypto.subtle.importKey("raw", chatKey, "AES-GCM", false, ["encrypt", "decrypt"])

// ---------- Files ----------

const fileContext = (fileId: string) => `file|${fileId}`

/** Encrypts a file with a key of its own, which then travels inside the message. */
export async function sealFile(fileId: string, content: BufferSource) {
  const raw = random(32)
  const key = await readyChatKey(raw)
  return {
    key: toBase64(raw),
    sealed: await encryptWith(key, content, fileContext(fileId)),
  }
}

/** Throws when the file was changed or is another one. */
export const openFile = async (fileId: string, key: string, sealed: Bytes) =>
  decryptWith(await readyChatKey(fromBase64(key)), sealed, fileContext(fileId))

// ---------- Messages ----------

export async function sealMessage(
  content: unknown,
  chatKey: CryptoKey,
  signing: CryptoKey,
  context: string
): Promise<string> {
  const body = await encryptWith(chatKey, encode(JSON.stringify(content)), context)
  return toBase64(await sign(signing, body, context))
}

/** Throws when it was changed, moved, or not written by the owner of `signingKey`. */
export async function openMessage(
  sealed: string,
  chatKey: CryptoKey,
  signingKey: string,
  context: string
): Promise<unknown> {
  const body = await readSigned(signingKey, fromBase64(sealed), context)
  return JSON.parse(decode(await decryptWith(chatKey, body, context)))
}

/** The private keys of a person, for one of their devices. */
export const setContext = (exchangeKey: string, deviceId: string) =>
  `keys|${exchangeKey}|${deviceId}`
/** The private key of the super admin, for the keys of the owner. */
export const adminContext = (adminExchangeKey: string, ownerKeysId: string) =>
  `admin|${adminExchangeKey}|${ownerKeysId}`

/** Which copy of which key this is. The receiver is a person's keys or the super admin's. */
export const keyContext = (chatId: string, version: number, receiverId: string) =>
  `key|${chatId}|${version}|${receiverId}`

export const messageContext = (
  chatId: string,
  version: number,
  senderKeysId: string,
  clientId: string
) => `message|${chatId}|${version}|${senderKeysId}|${clientId}`

export const reactionContext = (
  chatId: string,
  version: number,
  keysId: string,
  messageId: string
) => `reaction|${chatId}|${version}|${keysId}|${messageId}`

export const callContext = (
  chatId: string,
  version: number,
  keysId: string,
  callId: string
) => `call|${chatId}|${version}|${keysId}|${callId}`

/**
 * Sixty digits that are the same for two people who have the real keys of each other. When they
 * compare them face to face, they know that nobody stands in between.
 */
export async function securityCode(one: PublicKeys, other: PublicKeys): Promise<string> {
  const both = [one, other]
    .map(({ exchangeKey, signingKey }) => `${exchangeKey}|${signingKey}`)
    .sort()
  const bytes = new Uint8Array(
    await crypto.subtle.digest("SHA-512", encode(`bizora code ${both.join("|")}`))
  )
  return Array.from({ length: 12 }, (_, index) => {
    const part = bytes.slice(index * 5, index * 5 + 5)
    const value = part.reduce((sum, byte) => sum * 256 + byte, 0)
    return String(value % 100_000).padStart(5, "0")
  }).join(" ")
}
