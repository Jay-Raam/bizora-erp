import type { Metadata } from "next"
import Link from "next/link"
import { InboxIcon, PlusIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { SignOutButton } from "@/features/auth/sign-out-button"
import {
  OrganisationDirectory,
  type OrganisationRow,
} from "@/features/organisation/organisation-directory"
import { RequestStatusNote } from "@/features/onboarding/request-status"
import { InviteList } from "@/features/workspace/invite-list"
import { ALL_BRANCHES } from "@/features/workspace/workspace-data"
import { getMyPlaces } from "@/server/http/workspace-page"
import { STATES } from "@/shared/india"

export const metadata: Metadata = { title: "Choose organisation" }

export default async function OrganisationsPage() {
  const { organisations, invites, request, isAdmin, ownsOne } = await getMyPlaces()
  const isNew = organisations.length === 0
  const canCreate = ownsOne || isAdmin
  const isWaiting = request?.status === "pending"

  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight">
        {isNew ? "Set up your organisation" : "Where are you working?"}
      </h1>
      <p className="mt-2 mb-8 text-muted-foreground">
        {isNew
          ? "Register your company, or accept an invite if it is already here."
          : "Choose an organisation. You can switch at any time."}
      </p>
      <div className="flex flex-col gap-8">
        {request && !ownsOne && <RequestStatusNote request={request} />}
        {invites.length > 0 && <InviteList invites={invites} />}
        {!isNew && <OrganisationDirectory rows={organisations.map(toRow)} />}
        <div className="flex items-center justify-between">
          <div className="flex flex-wrap gap-2">
            {(canCreate || !isWaiting) && (
              <Button
                asChild
                variant={isNew ? "default" : "outline"}
                className={isNew ? "" : "bg-background"}
              >
                <Link href="/organisations/new">
                  <PlusIcon />{" "}
                  {canCreate ? "New organisation" : "Register your organisation"}
                </Link>
              </Button>
            )}
            {isAdmin && (
              <Button asChild variant="outline" className="bg-background">
                <Link href="/admin/requests">
                  <InboxIcon /> Organisation requests
                </Link>
              </Button>
            )}
          </div>
          <SignOutButton />
        </div>
      </div>
    </>
  )
}

type Mine = Awaited<ReturnType<typeof getMyPlaces>>["organisations"][number]

function toRow({ profile, branches, ...organisation }: Mine): OrganisationRow {
  const { slug, active, canEnter } = organisation
  // With a single branch there is nothing to choose, so go straight in.
  const only = branches.length === 1 ? branches[0] : null
  const stateCode = profile?.address.stateCode
  return {
    ...organisation,
    id: slug,
    active,
    href: only ? `/o/${slug}/b/${only.slug}${only.startPage}` : `/organisations/${slug}`,
    detailsHref:
      canEnter && profile ? `/o/${slug}/b/${ALL_BRANCHES}/settings/organisation` : null,
    places: only ? only.name : `${branches.length} branches`,
    legalName: profile?.legalName ?? "",
    code: profile?.code ?? "",
    type: profile?.type ?? "",
    city: profile?.address.city ?? "",
    state: STATES.find((state) => state.code === stateCode)?.name ?? "",
    phone: profile?.mobile || profile?.landline || "",
    email: profile?.email ?? "",
  }
}
