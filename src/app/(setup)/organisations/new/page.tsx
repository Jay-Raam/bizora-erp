import type { Metadata } from "next"
import { NewOrganisationForm } from "@/features/organisation/new-organisation-form"
import { RequestForm } from "@/features/onboarding/request-form"
import { myRequest } from "@/server/modules/requests/requests.service"
import { toCompanyForm } from "@/shared/onboarding/company.schema"
import { requireSession } from "@/server/http/session"
import { canCreateOrganisation } from "@/server/http/workspace-page"

export const metadata: Metadata = { title: "New organisation" }

export default async function NewOrganisationPage() {
  const session = await requireSession()
  // The first organisation is asked for, and made when it is approved.
  if (!(await canCreateOrganisation(session))) {
    const request = await myRequest(session.userId)
    return (
      <RequestForm
        earlier={
          request?.status === "rejected"
            ? toCompanyForm({
                ...request.details,
                name: request.company,
                profit: request.profit,
              })
            : null
        }
      />
    )
  }
  // An owner needs an authenticator app before the first look inside, and also for a picture.
  return <NewOrganisationForm canAddLogo={session.mfaAt !== null} />
}
