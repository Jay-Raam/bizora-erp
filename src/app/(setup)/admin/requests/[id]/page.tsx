import type { Metadata } from "next"
import { RequestDetail } from "@/features/onboarding/request-detail"
import { requireAdminPage } from "@/server/http/admin-page"

export const metadata: Metadata = { title: "Organisation request" }

export default async function OrganisationRequestPage({
  params,
}: PageProps<"/admin/requests/[id]">) {
  await requireAdminPage()
  return <RequestDetail id={(await params).id} />
}
