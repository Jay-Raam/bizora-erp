import type { Metadata } from "next"
import { OrganisationEditor } from "@/features/organisation/edit-organisation-form"

export const metadata: Metadata = { title: "Edit organisation" }

export default function EditOrganisationPage() {
  return <OrganisationEditor />
}
