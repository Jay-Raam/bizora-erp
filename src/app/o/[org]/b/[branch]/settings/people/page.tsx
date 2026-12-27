import type { Metadata } from "next"
import { PeopleSettings } from "@/features/settings/people/people-settings"

export const metadata: Metadata = { title: "Working time and leave" }

export default function Page() {
  return <PeopleSettings />
}
