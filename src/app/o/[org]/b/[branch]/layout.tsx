import { notFound, redirect } from "next/navigation"
import { ApiProvider } from "@/components/shell/api-provider"
import { AppSidebar } from "@/components/shell/app-sidebar"
import { CommandMenu } from "@/components/shell/command-menu"
import { SiteHeader } from "@/components/shell/site-header"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { CallWindow } from "@/features/chat/calls/call-window"
import { RoomWindowLater } from "@/features/chat/calls/room-window-later"
import { ChatLine } from "@/features/chat/chat-line"
import { KeepNotificationsGoing } from "@/features/chat/notifications"
import { SetupWaiting } from "@/features/onboarding/setup-waiting"
import { PrintedSheet } from "@/features/reports/printed-sheet"
import { RememberPlace } from "@/features/workspace/remember-place"
import { NoRoleYet } from "@/features/workspace/no-role-yet"
import { WorkspaceProvider } from "@/features/workspace/workspace-context"
import { ALL_BRANCHES } from "@/features/workspace/workspace-data"
import { getWorkspace } from "@/server/http/workspace-page"

export default async function WorkspaceLayout({
  children,
  params,
}: LayoutProps<"/o/[org]/b/[branch]">) {
  const { org, branch } = await params
  const data = await getWorkspace(org)
  if (!data) return <NoRoleYet />
  if (branch !== ALL_BRANCHES && !data.branches.some((entry) => entry.slug === branch))
    notFound()
  // Nothing of a new organisation opens before its details are filled in and locked.
  if (data.organisation.stage === "setup") {
    if (data.everywhere.includes("organisation.edit"))
      redirect(`/organisations/${org}/setup`)
    return <SetupWaiting />
  }

  return (
    <ApiProvider key={org}>
      <WorkspaceProvider data={data} branchSlug={branch}>
        <SidebarProvider>
          <AppSidebar />
          <SidebarInset className="min-w-0">
            <SiteHeader />
            <div className="flex min-w-0 flex-1 flex-col p-4 md:p-6">{children}</div>
          </SidebarInset>
          <CommandMenu />
          <ChatLine />
          <CallWindow />
          <RoomWindowLater />
          <KeepNotificationsGoing />
          <RememberPlace />
          <PrintedSheet />
        </SidebarProvider>
      </WorkspaceProvider>
    </ApiProvider>
  )
}
