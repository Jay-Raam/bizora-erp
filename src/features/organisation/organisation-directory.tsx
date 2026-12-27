"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { DownloadIcon, LayoutGridIcon, TableIcon } from "lucide-react"
import { parseAsStringLiteral, useQueryState } from "nuqs"
import { DataTable, type ListColumn } from "@/components/common/data-table/data-table"
import { ListEmpty } from "@/components/common/list-empty"
import { ListToolbar } from "@/components/common/list-toolbar"
import { OrganisationLogo } from "@/components/common/organisation-logo"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { WorkspaceChooser } from "@/features/workspace/workspace-chooser"
import { download } from "@/lib/download"
import { toCsv } from "@/shared/csv"

/** An organisation of this person. What they may not see is empty. */
export type OrganisationRow = {
  id: string
  slug: string
  name: string
  trade: string
  logo: string | null
  active: boolean
  /** Where a click leads. */
  href: string
  /** The page with all details, for people who may see them. */
  detailsHref: string | null
  /** The name of the only branch, or how many there are. */
  places: string
  legalName: string
  code: string
  type: string
  city: string
  state: string
  phone: string
  email: string
}

const VIEWS = ["cards", "table"] as const

/** The organisations of a person, as cards for choosing or as a table with their details. */
export function OrganisationDirectory({ rows }: { rows: OrganisationRow[] }) {
  const router = useRouter()
  const [view, setView] = useQueryState(
    "view",
    parseAsStringLiteral(VIEWS).withDefault("cards")
  )
  const [search, setSearch] = useState("")
  const wanted = search.trim().toLowerCase()
  const found = rows.filter((row) =>
    [row.name, row.trade, row.legalName, row.code, row.city, row.state]
      .join(" ")
      .toLowerCase()
      .includes(wanted)
  )
  const toolbar = (
    <>
      <ListToolbar
        search={search}
        onSearch={setSearch}
        searchLabel="Search organisations"
        placeholder="Name or city"
      />
      <ToggleGroup
        type="single"
        variant="outline"
        className="bg-background"
        value={view}
        // Pressing the chosen one again gives "", and one of them always stays on.
        onValueChange={(value) => value && setView(value as (typeof VIEWS)[number])}
      >
        <ToggleGroupItem value="cards" aria-label="Show as cards">
          <LayoutGridIcon />
        </ToggleGroupItem>
        <ToggleGroupItem value="table" aria-label="Show as a table">
          <TableIcon />
        </ToggleGroupItem>
      </ToggleGroup>
    </>
  )
  const empty = <ListEmpty title="No organisation found" hint="Try another word." />

  if (view === "cards")
    return (
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-2">{toolbar}</div>
        {found.length === 0 ? (
          empty
        ) : (
          <WorkspaceChooser
            choices={found.map((row) => ({
              href: row.href,
              title: row.name,
              description: [row.trade, row.places].filter(Boolean).join(", "),
              media: <OrganisationLogo organisation={row} className="size-10" />,
              badge: row.active ? undefined : <Badge variant="outline">Off</Badge>,
            }))}
          />
        )}
      </div>
    )

  return (
    <div data-wide>
      <DataTable
        rows={found}
        columns={COLUMNS}
        initialSorting={[{ id: "name", desc: false }]}
        onOpen={(row) => router.push(row.href)}
        empty={empty}
        toolbar={
          <>
            {toolbar}
            <Button
              variant="outline"
              onClick={() => download("organisations.csv", writeFile(found), "text/csv")}
            >
              <DownloadIcon /> CSV
            </Button>
          </>
        }
        renderCompact={(row) => (
          <Item asChild className="px-1 py-3">
            <Link href={row.href}>
              <ItemContent>
                <ItemTitle>
                  {row.name}
                  {!row.active && <Badge variant="outline">Off</Badge>}
                </ItemTitle>
                <ItemDescription>
                  {[row.type, row.city, row.places].filter(Boolean).join(", ")}
                </ItemDescription>
              </ItemContent>
            </Link>
          </Item>
        )}
      />
    </div>
  )
}

const plain = (key: keyof OrganisationRow & string, label: string) => ({
  id: key,
  label,
  header: label,
  accessorFn: (row: OrganisationRow) => row[key],
})

const COLUMNS: ListColumn<OrganisationRow>[] = [
  {
    ...plain("name", "Organisation"),
    enableHiding: false,
    cell: ({ row: { original: row } }) => (
      <span className="flex items-center gap-3">
        <OrganisationLogo organisation={row} />
        <span>
          {/* A link too, so that it can be reached without a mouse. */}
          <Link
            href={row.href}
            className="font-medium"
            onClick={(event) => event.stopPropagation()}
          >
            {row.name}
          </Link>
          <span className="block text-xs text-muted-foreground">{row.legalName}</span>
        </span>
      </span>
    ),
  },
  plain("code", "Code"),
  plain("type", "Type"),
  plain("city", "City"),
  plain("state", "State"),
  plain("places", "Branches"),
  plain("phone", "Phone"),
  plain("email", "Email"),
  {
    ...plain("active", "Status"),
    accessorFn: (row) => (row.active ? "On" : "Off"),
    cell: ({ row: { original: row } }) => (
      <Badge variant={row.active ? "secondary" : "outline"}>
        {row.active ? "On" : "Off"}
      </Badge>
    ),
  },
  {
    id: "details",
    label: "Details",
    header: "",
    enableSorting: false,
    enableHiding: false,
    cell: ({ row: { original: row } }) =>
      row.detailsHref && (
        <Button variant="ghost" size="sm" asChild>
          <Link
            href={row.detailsHref}
            aria-label={`Details of ${row.name}`}
            onClick={(event) => event.stopPropagation()}
          >
            Details
          </Link>
        </Button>
      ),
  },
]

const writeFile = (rows: OrganisationRow[]) =>
  toCsv(
    [
      "Organisation",
      "Legal name",
      "Code",
      "Type",
      "City",
      "State",
      "Branches",
      "Phone",
      "Email",
      "Status",
    ],
    rows.map((row) => [
      row.name,
      row.legalName,
      row.code,
      row.type,
      row.city,
      row.state,
      row.places,
      row.phone,
      row.email,
      row.active ? "On" : "Off",
    ])
  )
