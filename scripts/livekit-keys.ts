import { execFileSync } from "node:child_process"
import { createHmac } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { parseEnv } from "node:util"

/**
 * Waits for what is copied at LiveKit: `pnpm livekit:keys`. It understands the whole block of
 * settings as well as one value after the other. With all three it asks LiveKit whether they work,
 * keeps them in the files on this computer, and puts them on the clipboard for the settings of
 * Vercel. It never prints them.
 */

const FILES = [".env.demo", ".env.local"]
const NAMES = ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"] as const
type Keys = Partial<Record<(typeof NAMES)[number], string>>

const clipboard = (text?: string) =>
  execFileSync(
    "powershell",
    [
      "-NoProfile",
      "-Command",
      text === undefined ? "Get-Clipboard -Raw" : "$input | Set-Clipboard",
    ],
    { encoding: "utf8", input: text }
  )

function find(text: string): Keys {
  const found = {
    LIVEKIT_URL: /wss:\/\/[a-z0-9.-]+/i.exec(text)?.[0],
    LIVEKIT_API_KEY: /\bAPI[A-Za-z0-9]{8,20}\b/.exec(text)?.[0],
    LIVEKIT_API_SECRET:
      /LIVEKIT_API_SECRET\s*=\s*"?([A-Za-z0-9]{32,})/.exec(text)?.[1] ??
      /(?<![A-Za-z0-9])[A-Za-z0-9]{40,}(?![A-Za-z0-9])/.exec(text)?.[0],
  }
  return Object.fromEntries(Object.entries(found).filter(([, value]) => value))
}

const read = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : "")

function keep(file: string, keys: Keys) {
  const others = read(file)
    .split("\n")
    .filter((line) => !NAMES.some((name) => line.startsWith(`${name}=`)))
    .join("\n")
    .trimEnd()
  const lines = NAMES.flatMap((name) => (keys[name] ? [`${name}=${keys[name]}`] : []))
  writeFileSync(file, `${others}\n${lines.join("\n")}\n`)
}

/** Asks for the list of rooms, which only works with a right pair of keys. */
async function works(keys: Required<Keys>): Promise<boolean> {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url")
  const now = Math.floor(Date.now() / 1000)
  const body = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({
    iss: keys.LIVEKIT_API_KEY,
    nbf: now - 10,
    exp: now + 60,
    video: { roomList: true },
  })}`
  const signature = createHmac("sha256", keys.LIVEKIT_API_SECRET)
    .update(body)
    .digest("base64url")
  const reply = await fetch(
    `${keys.LIVEKIT_URL.replace(/^ws/, "http")}/twirp/livekit.RoomService/ListRooms`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${body}.${signature}`,
      },
      body: "{}",
    }
  )
  return reply.ok
}

const WORDS = {
  LIVEKIT_URL: "the address (wss://...)",
  LIVEKIT_API_KEY: "the API key",
  LIVEKIT_API_SECRET: "the secret",
}
/** Long enough to find the buttons without hurry. */
const WAITS = 10 * 60_000
const pause = (wait: number) => new Promise((done) => setTimeout(done, wait))

/** Looks at the clipboard again and again, so that copying at LiveKit is all there is to do. */
async function collect(): Promise<Required<Keys>> {
  const before = parseEnv(read(FILES[0]))
  const keys: Keys = Object.fromEntries(
    NAMES.flatMap((name) => (before[name] ? [[name, before[name]]] : []))
  )
  const until = Date.now() + WAITS
  let told = ""
  while (Date.now() < until) {
    const found = find(clipboard())
    for (const name of NAMES)
      if (found[name] && found[name] !== keys[name]) {
        keys[name] = found[name]
        console.log(`Got ${WORDS[name]}.`)
      }
    const missing = NAMES.filter((name) => !keys[name]).map((name) => WORDS[name])
    if (missing.length === 0) return keys as Required<Keys>
    const words = missing.join(" and ")
    if (words !== told) console.log(`Now copy at LiveKit: ${words}. I am waiting.`)
    told = words
    await pause(1_000)
  }
  throw new Error(
    "Nothing was copied for ten minutes. Run this again when you are ready."
  )
}

async function main() {
  const all = await collect()
  if (!(await works(all)))
    throw new Error(
      "LiveKit does not accept these. Make a new key there and run this again."
    )
  for (const file of FILES) keep(file, all)
  clipboard(NAMES.map((name) => `${name}=${all[name]}`).join("\n"))
  console.log(
    "LiveKit works. All three are saved on this computer, and on your clipboard now."
  )
  console.log(
    "Last step, in Vercel: Add Environment Variable, first Key box, Ctrl + V, Save."
  )
}

main().catch((error) => {
  console.error((error as Error).message)
  process.exit(1)
})
