"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { ChevronRightIcon } from "lucide-react"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "@/components/ui/sidebar"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { useWaitingApprovals } from "@/features/approvals/use-approvals"
import { useUnreadChats } from "@/features/chat/use-chat"
import type { NavigationItem } from "./navigation"
import { useNavigation } from "./use-navigation"

export function NavMain() {
  const navigation = useNavigation()
  const counts: Record<string, number> = {
    "/approvals": useWaitingApprovals().approvals.length,
    "/chat": useUnreadChats(),
  }
  return (
    <SidebarGroup>
      <SidebarMenu>
        {navigation.map((item) =>
          item.children ? (
            <NavSection key={item.path} item={item} />
          ) : (
            <NavLink key={item.path} item={item} count={counts[item.path] ?? 0} />
          )
        )}
      </SidebarMenu>
    </SidebarGroup>
  )
}

function useIsCurrent() {
  const pathname = usePathname()
  const { basePath } = useWorkspace()
  return (path: string) => {
    const href = basePath + path
    return pathname === href || (path !== "" && pathname.startsWith(`${href}/`))
  }
}

/** "/gst/matching" is its own entry, so "/gst" is not marked as well. */
const isBestMatch = (
  path: string,
  siblings: { path: string }[],
  isCurrent: (path: string) => boolean
) =>
  isCurrent(path) &&
  !siblings.some((other) => other.path.length > path.length && isCurrent(other.path))

function NavLink({ item, count }: { item: NavigationItem; count: number }) {
  const { basePath } = useWorkspace()
  const { setOpenMobile } = useSidebar()
  const isCurrent = useIsCurrent()
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild tooltip={item.title} isActive={isCurrent(item.path)}>
        <Link href={basePath + item.path} onClick={() => setOpenMobile(false)}>
          <item.icon />
          <span>{item.title}</span>
        </Link>
      </SidebarMenuButton>
      {count > 0 && <SidebarMenuBadge>{count}</SidebarMenuBadge>}
    </SidebarMenuItem>
  )
}

function NavSection({ item }: { item: NavigationItem }) {
  const { basePath } = useWorkspace()
  const { state, isMobile, setOpen, setOpenMobile } = useSidebar()
  const isCurrent = useIsCurrent()
  return (
    <Collapsible asChild defaultOpen={isCurrent(item.path)} className="group/collapsible">
      <SidebarMenuItem>
        <CollapsibleTrigger asChild>
          <SidebarMenuButton
            tooltip={item.title}
            // The icon-only sidebar has no room for sub-pages, so widen it first.
            onClick={() => state === "collapsed" && !isMobile && setOpen(true)}
          >
            <item.icon />
            <span>{item.title}</span>
            <ChevronRightIcon className="ml-auto transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
          </SidebarMenuButton>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <SidebarMenuSub>
            {item.children?.map((child) => (
              <SidebarMenuSubItem key={child.path}>
                <SidebarMenuSubButton
                  asChild
                  isActive={isBestMatch(child.path, item.children ?? [], isCurrent)}
                >
                  <Link href={basePath + child.path} onClick={() => setOpenMobile(false)}>
                    <span>{child.title}</span>
                  </Link>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            ))}
          </SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  )
}
