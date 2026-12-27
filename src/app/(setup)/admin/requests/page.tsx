import type { Metadata } from "next"
import { RequestList } from "@/features/onboarding/request-list"
import { requireAdminPage } from "@/server/http/admin-page"

export const metadata: Metadata = { title: "Organisation requests" }

export default async function OrganisationRequestsPage() {
  await requireAdminPage()
  return <RequestList />
}
