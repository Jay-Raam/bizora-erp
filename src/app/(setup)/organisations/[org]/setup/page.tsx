import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { SetupForm } from "@/features/onboarding/setup-form"
import { getSetup } from "@/server/http/workspace-page"

export const metadata: Metadata = { title: "Set up your organisation" }

export default async function SetupPage({
  params,
}: PageProps<"/organisations/[org]/setup">) {
  const { org } = await params
  const setup = await getSetup(org)
  // Done once and never again.
  if (!setup) redirect(`/organisations/${org}`)
  return <SetupForm organisation={org} {...setup} />
}
