"use client"

import Link from "next/link"
import {
  Building2Icon,
  ChevronsUpDownIcon,
  InboxIcon,
  LogOutIcon,
  ShieldCheckIcon,
} from "lucide-react"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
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
import { useWorkspace } from "@/features/workspace/workspace-context"
import { signOut } from "@/features/auth/sign-out-button"

export function NavUser() {
  const { isMobile } = useSidebar()
  const { branch, branches, user } = useWorkspace()
  const rolesInView = new Set(
    (branch ? [branch] : branches).map((entry) => entry.roles.join(", "))
  )
  const role = rolesInView.size === 1 ? [...rolesInView][0] : "Role depends on branch"

  const initials = user.name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent">
              <Avatar>
                <AvatarFallback className="bg-sidebar-accent text-sidebar-accent-foreground">
                  {initials}
                </AvatarFallback>
              </Avatar>
              <span className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-medium">{user.name}</span>
                <span className="truncate text-xs">{role}</span>
              </span>
              <ChevronsUpDownIcon className="ml-auto size-4" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-60"
            side={isMobile ? "bottom" : "right"}
            align="end"
          >
            <DropdownMenuLabel className="font-normal text-muted-foreground">
              {user.email}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {user.platformAdmin && (
              <DropdownMenuItem asChild>
                <Link href="/admin/requests">
                  <InboxIcon /> Organisation requests
                </Link>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem asChild>
              <Link href="/security">
                <ShieldCheckIcon /> Security and devices
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/organisations">
                <Building2Icon /> Change organisation
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={signOut}>
              <LogOutIcon /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
