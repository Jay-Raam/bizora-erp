import type { Metadata } from "next"
import { AccessKeys } from "@/features/api-keys/access-keys"

export const metadata: Metadata = { title: "Access keys" }

export default function Page() {
  return <AccessKeys />
}
