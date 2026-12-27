"use client"

import Link from "next/link"
import { PencilIcon } from "lucide-react"
import { parseAsStringLiteral, useQueryState } from "nuqs"
import { Facts } from "@/components/common/facts"
import { ListEmpty } from "@/components/common/list-empty"
import { LoadError } from "@/components/common/load-error"
import { OrganisationLogo } from "@/components/common/organisation-logo"
import { PageHeader } from "@/components/common/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ImageField } from "@/features/papers/image-field"
import { PaymentDetailsForm } from "@/features/papers/payment-details-form"
import { pictureOf, useDocumentSettings } from "@/features/papers/use-document-settings"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SetOrganisationActiveDocument } from "@/graphql/generated/graphql"
import { useChange } from "@/lib/use-change"
import { IMAGE_KINDS } from "@/shared/documents/branding"
import { BranchList } from "./branch-list"
import { DivisionTypes } from "./division-types"
import { EmployeeFields } from "./employee-fields"
import { MenuConfig } from "./menu-config"
import { Numbering } from "./numbering"
import { OrganisationFacts } from "./organisation-facts"
import { OrganisationPicker } from "./organisation-picker"
import { PlacesList } from "./places-list"
import { useOrganisation, useProfile, type Organisation } from "./use-profile"

export const MFA_RULES = {
  sensitive: "Owners and roles that need it",
  everyone: "Everyone",
  optional: "Nobody has to",
} as const

const TABS = [
  { key: "general", label: "General" },
  { key: "branches", label: "Branches" },
  { key: "units", label: "Units" },
  { key: "locations", label: "Locations" },
  { key: "logos", label: "Logos" },
  { key: "bank", label: "Bank" },
  { key: "divisions", label: "Division types" },
  { key: "menus", label: "Menus" },
  { key: "fields", label: "Employee fields" },
  { key: "numbering", label: "Numbering" },
] as const
type Tab = (typeof TABS)[number]["key"]

export function OrganisationSettings() {
  const { settings, canEverywhere, basePath, organisation } = useWorkspace()
  const details = useOrganisation()
  const profile = useProfile()
  const [tab, setTab] = useQueryState(
    "show",
    parseAsStringLiteral(TABS.map((one) => one.key)).withDefault("general")
  )
  if (details.isPending || profile.isPending) return <Skeleton className="h-96" />
  if (details.isError)
    return <LoadError error={details.error} onRetry={() => details.refetch()} />
  if (profile.error)
    return <LoadError error={profile.error} onRetry={() => profile.refetch()} />

  const seesPlaces =
    profile.allowed || settings.can("branch.add") || settings.can("branch.edit")
  const seesPapers = canEverywhere("papers.edit")
  const hidden: Partial<Record<Tab, boolean>> = {
    units: !seesPlaces,
    locations: !seesPlaces,
    logos: !seesPapers,
    bank: !seesPapers,
    divisions: !profile.allowed,
    menus: !canEverywhere("branch.edit"),
    fields: !profile.allowed,
    numbering: !canEverywhere("branch.edit"),
  }
  const divisionTypes = profile.data?.divisionTypes ?? []

  return (
    <div className="flex items-start gap-8">
      <OrganisationPicker />
      <div className="flex min-w-0 flex-1 flex-col gap-6">
        <div className="flex items-start gap-3">
          <OrganisationLogo organisation={organisation} className="size-12 text-lg" />
          <div className="min-w-0 flex-1">
            <PageHeader
              title={details.data.organisation.name}
              description={details.data.organisation.trade}
            >
              {canEverywhere("organisation.edit") && (
                <Button asChild>
                  <Link href={`${basePath}/settings/organisation/edit`}>
                    <PencilIcon /> Edit
                  </Link>
                </Button>
              )}
            </PageHeader>
          </div>
        </div>
        <Tabs
          value={hidden[tab] ? "general" : tab}
          onValueChange={(value) => setTab(value as Tab)}
        >
          {/* The names are wider than a phone, so this row can be pushed sideways. */}
          <div className="-mx-1 overflow-x-auto px-1 pb-1">
            <TabsList>
              {TABS.filter(({ key }) => !hidden[key]).map(({ key, label }) => (
                <TabsTrigger key={key} value={key}>
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          <TabsContent value="general" className="mt-4">
            <General details={details.data.organisation} profile={profile.data} />
          </TabsContent>
          <TabsContent value="branches" className="mt-4">
            <BranchList branches={details.data.organisation.branches} />
          </TabsContent>
          <TabsContent value="units" className="mt-4">
            <PlacesList kind="unit" divisionTypes={divisionTypes} />
          </TabsContent>
          <TabsContent value="locations" className="mt-4">
            <PlacesList kind="location" divisionTypes={divisionTypes} />
          </TabsContent>
          <TabsContent value="logos" className="mt-4">
            <Papers part="logos" />
          </TabsContent>
          <TabsContent value="bank" className="mt-4">
            <Papers part="bank" />
          </TabsContent>
          <TabsContent value="divisions" className="mt-4">
            <DivisionTypes names={divisionTypes} />
          </TabsContent>
          <TabsContent value="numbering" className="mt-4">
            <Numbering branches={details.data.organisation.branches} />
          </TabsContent>
          <TabsContent value="menus" className="mt-4">
            <MenuConfig />
          </TabsContent>
          <TabsContent value="fields" className="mt-4">
            {profile.data && (
              <EmployeeFields
                key={profile.data.employeeFields.join()}
                asked={profile.data.employeeFields}
                chosenBefore={profile.data.employeeFieldsChosen}
              />
            )}
          </TabsContent>
        </Tabs>
      </div>
    </div>
  )
}

function General({
  details,
  profile,
}: {
  details: Organisation
  profile: ReturnType<typeof useProfile>["data"]
}) {
  return (
    <div className="flex flex-col gap-10">
      <Facts
        facts={[
          {
            label: "On or off",
            value: profile ? (
              <ActiveSwitch active={profile.active} canSwitch={profile.canSwitch} />
            ) : null,
          },
          { label: "Branches", value: String(details.branches.length) },
          {
            label: "Who must use an authenticator app",
            value: MFA_RULES[details.mfaPolicy],
          },
        ]}
      />
      {profile && <OrganisationFacts profile={profile.profile} />}
      {profile && !profile.profile.legalName && !profile.profile.pan && (
        <ListEmpty
          title="Some details are still empty"
          hint="Press Edit to add the legal name, address, tax numbers and contact people."
        />
      )}
    </div>
  )
}

/** While it is off, only the owners can still go in. */
function ActiveSwitch({ active, canSwitch }: { active: boolean; canSwitch: boolean }) {
  const { at } = useWorkspace().settings
  const change = useChange(SetOrganisationActiveDocument, "Saved")
  if (!canSwitch)
    return (
      <Badge variant={active ? "secondary" : "outline"}>{active ? "On" : "Off"}</Badge>
    )
  return (
    <span className="flex items-center gap-2">
      <Switch
        aria-label="The organisation is on"
        checked={active}
        disabled={change.isPending}
        onCheckedChange={(next) => change.mutate({ at, active: next })}
      />
      <span className="font-normal text-muted-foreground">
        {active ? "Everybody can work" : "Only owners can go in"}
      </span>
    </span>
  )
}

/** The same as in "Papers and logo", which also has the signature and the terms. */
function Papers({ part }: { part: "logos" | "bank" }) {
  const query = useDocumentSettings()
  if (query.isPending) return <Skeleton className="h-40 max-w-3xl" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const settings = query.data.documentSettings
  return (
    <div className="flex max-w-3xl flex-col gap-3">
      {part === "bank" ? (
        <PaymentDetailsForm payment={settings.payment} />
      ) : (
        IMAGE_KINDS.filter((kind) => kind !== "signature").map((kind) => (
          <ImageField key={kind} kind={kind} image={pictureOf(settings, kind)} />
        ))
      )}
    </div>
  )
}
