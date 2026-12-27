"use client"

import Link from "next/link"
import {
  CheckIcon,
  ChevronsUpDownIcon,
  LayersIcon,
  ListIcon,
  StoreIcon,
} from "lucide-react"
import { OrganisationLogo } from "@/components/common/organisation-logo"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar"
import { useWorkspace } from "./workspace-context"
import { ALL_BRANCHES } from "./workspace-data"

/** Changes branch or organisation. The new place is part of the address, so tabs never mix. */
export function WorkspaceSwitcher() {
  const { isMobile } = useSidebar()
  const { organisation, otherOrganisations, openBranches, branch } = useWorkspace()

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
            >
              <OrganisationLogo organisation={organisation} />
              <span className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-semibold">{organisation.name}</span>
                <span className="truncate text-xs">
                  {branch?.name ?? "All my branches"}
                </span>
              </span>
              <ChevronsUpDownIcon className="ml-auto" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-72"
            align="start"
            side={isMobile ? "bottom" : "right"}
            sideOffset={4}
          >
            <DropdownMenuLabel className="text-xs text-muted-foreground">
              Branches in {organisation.name}
            </DropdownMenuLabel>
            {openBranches.map((entry) => (
              <DropdownMenuItem key={entry.slug} asChild>
                <Link href={`/o/${organisation.slug}/b/${entry.slug}`}>
                  <StoreIcon />
                  <span className="grid flex-1 leading-tight">
                    {entry.name}
                    <span className="text-xs text-muted-foreground">
                      {entry.roles.join(", ")}
                    </span>
                  </span>
                  {branch?.slug === entry.slug && (
                    <CheckIcon aria-label="Current branch" />
                  )}
                </Link>
              </DropdownMenuItem>
            ))}
            {openBranches.length > 1 && (
              <DropdownMenuItem asChild>
                <Link href={`/o/${organisation.slug}/b/${ALL_BRANCHES}`}>
                  <LayersIcon />
                  <span className="flex-1">All my branches</span>
                  {!branch && <CheckIcon aria-label="Current view" />}
                </Link>
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            {otherOrganisations.length > 0 && (
              <DropdownMenuLabel className="text-xs text-muted-foreground">
                Other organisations
              </DropdownMenuLabel>
            )}
            {otherOrganisations.map((entry) => (
              <DropdownMenuItem key={entry.slug} asChild>
                <Link href={`/organisations/${entry.slug}`}>
                  <OrganisationLogo
                    organisation={entry}
                    className="size-6 rounded-md text-xs"
                  />
                  {entry.name}
                </Link>
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem asChild>
              <Link href="/organisations">
                <ListIcon />
                All organisations
              </Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
