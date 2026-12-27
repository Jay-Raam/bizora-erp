import type { Metadata } from "next"
import Link from "next/link"
import { ArrowLeftIcon, LayersIcon, StoreIcon } from "lucide-react"
import { OrganisationLogo } from "@/components/common/organisation-logo"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { NoRoleYet } from "@/features/workspace/no-role-yet"
import { WorkspaceChooser, type Choice } from "@/features/workspace/workspace-chooser"
import { ALL_BRANCHES } from "@/features/workspace/workspace-data"
import { getWorkspace } from "@/server/http/workspace-page"

export const metadata: Metadata = { title: "Choose branch" }

export default async function BranchesPage({
  params,
}: PageProps<"/organisations/[org]">) {
  const workspace = await getWorkspace((await params).org)
  if (!workspace) return <NoRoleYet />
  const { organisation, branches } = workspace

  const choices: Choice[] = branches
    .filter((branch) => !branch.closed)
    .map((branch) => ({
      href: `/o/${organisation.slug}/b/${branch.slug}${branch.startPage}`,
      title: branch.name,
      description: branch.headOffice ? `${branch.state}, head office` : branch.state,
      media: <StoreIcon />,
      badge: <Badge variant="secondary">{branch.roles.join(", ")}</Badge>,
    }))
  if (choices.length > 1) {
    choices.push({
      href: `/o/${organisation.slug}/b/${ALL_BRANCHES}`,
      title: "All my branches",
      description: "Lists and reports together",
      media: <LayersIcon />,
    })
  }

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        asChild
        className="mb-4 -ml-2.5 text-muted-foreground"
      >
        <Link href="/organisations">
          <ArrowLeftIcon /> Organisations
        </Link>
      </Button>
      <div className="flex items-center gap-3">
        <OrganisationLogo organisation={organisation} className="size-12 text-lg" />
        <h1 className="text-3xl font-semibold tracking-tight">{organisation.name}</h1>
      </div>
      <p className="mt-2 mb-8 text-muted-foreground">
        Choose a branch. You can switch at any time from the sidebar.
      </p>
      <WorkspaceChooser choices={choices} />
    </>
  )
}
