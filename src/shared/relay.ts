/** The relay in relay/worker.ts. Without one the chat asks for news every few seconds. */
export function relayUrl(): string {
  // Written out in full, because next.config.ts fills it in while building the demo.
  const url = process.env.RELAY_URL ?? ""
  if (url !== "" && !/^wss?:\/\/[^/\s;,]+$/.test(url))
    throw new Error("RELAY_URL has to look like wss://relay.example.com")
  return url
}
