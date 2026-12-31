import { z } from "zod"

/**
 * The makers of browsers run these. Our server sends to no other address, whatever a page asks,
 * because otherwise it could be made to knock on doors inside the network.
 */
const PUSH_HOSTS =
  /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/

function isPushAddress(text: string): boolean {
  try {
    const { protocol, hostname, port, username } = new URL(text)
    return (
      protocol === "https:" && port === "" && username === "" && PUSH_HOSTS.test(hostname)
    )
  } catch {
    return false
  }
}

export const pushAddressSchema = z
  .string()
  .max(1000)
  .refine(isPushAddress, "This browser cannot get notifications.")

export const pushDeviceSchema = z.object({
  endpoint: pushAddressSchema,
  /** A point on the curve P-256, and 16 random bytes. */
  publicKey: z.string().regex(/^[A-Za-z0-9_-]{87}=?$/),
  secret: z.string().regex(/^[A-Za-z0-9_-]{22}(==)?$/),
})
export type PushDevice = z.infer<typeof pushDeviceSchema>
