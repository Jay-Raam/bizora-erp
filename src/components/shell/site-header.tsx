"use client"

import { ThemeMenu } from "@/components/common/theme-menu"
import { Separator } from "@/components/ui/separator"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { ChatButton } from "@/features/chat/chat-button"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { CommandMenuButton } from "./command-menu"

/** Always shows where the user is working, so nothing lands in the wrong branch. */
export function SiteHeader() {
  const { organisation, branch } = useWorkspace()
  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-background/90 px-4 backdrop-blur md:rounded-t-xl md:px-6 print:hidden">
      <SidebarTrigger className="-ml-1.5" />
      <Separator
        orientation="vertical"
        className="mr-1 data-vertical:h-4 data-vertical:self-auto"
      />
      <p className="flex min-w-0 items-center gap-2 text-sm">
        <span className="truncate font-medium">{branch?.name ?? "All my branches"}</span>
        <span className="hidden truncate text-muted-foreground sm:inline">
          {organisation.name}
        </span>
      </p>
      <div className="ml-auto flex items-center gap-1.5">
        <CommandMenuButton />
        <ChatButton />
        <ThemeMenu />
      </div>
    </header>
  )
}
