"use client"

import { useEffect } from "react"
import Link from "next/link"
import { MessageCircleIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { showBadge } from "@/lib/push"
import { useUnreadChats } from "./use-chat"

/** In the bar at the top of every page. */
export function ChatButton() {
  const { basePath } = useWorkspace()
  const unread = useUnreadChats()
  useEffect(() => showBadge(unread), [unread])
  return (
    <Button variant="ghost" size="icon" asChild className="relative">
      <Link
        href={`${basePath}/chat`}
        aria-label={unread > 0 ? `Chat, ${unread} unread` : "Chat"}
      >
        <MessageCircleIcon />
        {unread > 0 && (
          <span className="absolute top-0 right-0 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[0.625rem] font-medium text-primary-foreground">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </Link>
    </Button>
  )
}
