import type { Metadata } from "next"
import { NewOrganisationForm } from "@/features/organisation/new-organisation-form"
import { RequestForm } from "@/features/onboarding/request-form"
import { requireSession } from "@/server/http/session"
import { canCreateOrganisation } from "@/server/http/workspace-page"

export const metadata: Metadata = { title: "New organisation" }

export default async function NewOrganisationPage() {
  const session = await requireSession()
  // The first organisation is asked for, and made when it is approved.
  if (!(await canCreateOrganisation(session))) return <RequestForm />
  // An owner needs an authenticator app before the first look inside, and also for a picture.
  return <NewOrganisationForm canAddLogo={session.mfaAt !== null} />
}
