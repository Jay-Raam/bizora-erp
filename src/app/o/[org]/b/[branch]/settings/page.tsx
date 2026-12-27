import { redirect } from "next/navigation"

export default async function SettingsPage({
  params,
}: PageProps<"/o/[org]/b/[branch]/settings">) {
  const { org, branch } = await params
  redirect(`/o/${org}/b/${branch}/settings/organisation`)
}
