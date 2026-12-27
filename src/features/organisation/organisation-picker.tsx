"use client"

import { useState } from "react"
import Link from "next/link"
import { SearchIcon } from "lucide-react"
import { OrganisationLogo } from "@/components/common/organisation-logo"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Item, ItemContent, ItemMedia, ItemTitle } from "@/components/ui/item"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ALL_BRANCHES } from "@/features/workspace/workspace-data"

/** The other organisations of this person, beside the open one. Nothing with only one. */
export function OrganisationPicker() {
  const { organisation, otherOrganisations } = useWorkspace()
  const [search, setSearch] = useState("")
  if (otherOrganisations.length === 0) return null
  const wanted = search.trim().toLowerCase()
  const found = [organisation, ...otherOrganisations]
    .sort((one, other) => one.name.localeCompare(other.name))
    .filter((one) => one.name.toLowerCase().includes(wanted))
  return (
    <nav
      aria-label="My organisations"
      className="hidden w-60 shrink-0 flex-col gap-3 xl:flex"
    >
      <InputGroup>
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
          type="search"
          aria-label="Search organisations"
          placeholder="Search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </InputGroup>
      <div className="flex flex-col gap-1">
        {found.map((one) => {
          const isOpen = one.slug === organisation.slug
          return (
            <Item
              key={one.slug}
              asChild
              size="sm"
              variant={isOpen ? "muted" : "default"}
              className="px-2 py-2"
            >
              <Link
                href={`/o/${one.slug}/b/${ALL_BRANCHES}/settings/organisation`}
                aria-current={isOpen ? "page" : undefined}
              >
                <ItemMedia>
                  <OrganisationLogo organisation={one} />
                </ItemMedia>
                <ItemContent className="min-w-0">
                  <ItemTitle className="truncate">{one.name}</ItemTitle>
                </ItemContent>
              </Link>
            </Item>
          )
        })}
        {found.length === 0 && (
          <p className="px-2 text-sm text-muted-foreground">Nothing found.</p>
        )}
      </div>
    </nav>
  )
}
