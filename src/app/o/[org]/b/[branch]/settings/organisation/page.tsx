import type { Metadata } from "next"
import { OrganisationSettings } from "@/features/organisation/organisation-settings"

export const metadata: Metadata = { title: "Organisation" }

export default function OrganisationSettingsPage() {
  return <OrganisationSettings />
}
