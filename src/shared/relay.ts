/** The relay in relay/worker.ts. Without one the chat asks for news every few seconds. */
export function relayUrl(): string {
  // Written out in full, because next.config.ts fills it in while building the demo.
  const url = process.env.RELAY_URL ?? ""
  if (url !== "" && !/^wss?:\/\/[^/\s;,]+$/.test(url))
    throw new Error("RELAY_URL has to look like wss://relay.example.com")
  return url
}

/** Where a page may connect to for calls of several people. LiveKit answers from many places. */
export function callSources(): string[] {
  const url = process.env.LIVEKIT_URL ?? ""
  if (!/^wss?:\/\/[^/\s;,]+$/.test(url)) return []
  const line = url.endsWith(".livekit.cloud") ? "wss://*.livekit.cloud" : url
  return [line, line.replace(/^ws/, "http")]
}

/** Where the encrypted files of the chat are. Empty without a relay. */
export const relayFiles = () => relayUrl().replace(/^ws/, "http")
