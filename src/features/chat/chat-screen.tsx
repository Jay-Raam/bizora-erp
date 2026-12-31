"use client"

import { useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useQuery } from "@tanstack/react-query"
import {
  BellIcon,
  CircleUserIcon,
  EllipsisVerticalIcon,
  KeyRoundIcon,
  LockIcon,
  ShieldCheckIcon,
  UsersIcon,
} from "lucide-react"
import { cn } from "cn"
import { ListEmpty } from "@/components/common/list-empty"
import { LoadError } from "@/components/common/load-error"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { NewAdminKey } from "./admin-key"
import type { Home, Me } from "./chat-device"
import { ChatList } from "./chat-list"
import { EncryptionNote } from "./encryption-note"
import { ChangePinDialog, ChatStep, EnterPin, NewPin } from "./chat-pin"
import { DirectThread, GroupThread } from "./chat-thread"
import { readDeviceKeys } from "./device-store"
import { NewGroupDialog } from "./group-dialogs"
import { MyProfileDialog } from "./my-profile"
import { NotificationsBanner, NotificationsDialog } from "./notifications"
import { useChatHome } from "./use-chat"

/** One step after the other: the key of the super admin, the PIN of the person, then the chats. */
export function ChatScreen() {
  const home = useChatHome()
  if (home.isPending) return <Skeleton className="h-96" />
  if (!home.data) return <LoadError error={home.error} onRetry={() => home.refetch()} />
  const { adminKey, isOwner, mine } = home.data.chatHome
  if (!adminKey) return isOwner ? <SwitchOn /> : <NotSwitchedOn />
  if (!mine) return <NewPin />
  return <OnThisDevice home={home.data.chatHome} mine={mine} adminKey={adminKey} />
}

function SwitchOn() {
  return (
    <ChatStep title="Switch chat on for your company">
      <p className="text-muted-foreground">
        Messages are end-to-end encrypted: only the people in a chat can read them. As the
        super admin you can open a chat too, with a secret phrase that only you have.
      </p>
      <NewAdminKey />
    </ChatStep>
  )
}

const NotSwitchedOn = () => (
  <ListEmpty
    title="Chat is not switched on yet"
    hint="The owner of your company opens this page once and switches it on."
  />
)

function OnThisDevice({
  home,
  mine,
  adminKey,
}: {
  home: Home
  mine: NonNullable<Home["mine"]>
  adminKey: NonNullable<Home["adminKey"]>
}) {
  const device = useQuery({
    queryKey: ["chat keys on this device", mine.id],
    queryFn: () => readDeviceKeys(mine.id),
    networkMode: "always",
    staleTime: Infinity,
  })
  if (device.isPending) return <Skeleton className="h-96" />
  if (!device.data) return <EnterPin mine={mine} onOpen={() => device.refetch()} />
  const me: Me = { keysId: mine.id, exchangeKey: mine.exchangeKey, keys: device.data }
  return <Chats home={home} me={me} salt={mine.salt} adminKey={adminKey} />
}

function Chats({
  home,
  me,
  salt,
  adminKey,
}: {
  home: Home
  me: Me
  salt: string
  adminKey: NonNullable<Home["adminKey"]>
}) {
  const { basePath } = useWorkspace()
  const search = useSearchParams()
  const [personId, groupId] = [search.get("with"), search.get("group")]
  const chosen = groupId ?? personId
  const [dialog, setDialog] = useState<"pin" | "group" | "profile" | "bell" | null>(null)
  const close = () => setDialog(null)
  return (
    <div className="grid h-[calc(100svh-5.5rem)] min-h-96 overflow-hidden rounded-xl border bg-card md:h-[calc(100svh-8rem)] md:grid-cols-[19rem_minmax(0,1fr)]">
      <div
        className={cn("flex min-h-0 flex-col md:border-r", chosen && "hidden md:flex")}
      >
        <div className="flex items-center justify-between gap-2 p-3 pb-0 pl-4">
          <h1 className="text-lg font-semibold tracking-tight">Chat</h1>
          <div className="flex">
            <Button
              variant="ghost"
              size="icon"
              aria-label="New group"
              onClick={() => setDialog("group")}
            >
              <UsersIcon />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="Chat settings">
                  <EllipsisVerticalIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem onSelect={() => setDialog("profile")}>
                  <CircleUserIcon /> My profile
                </DropdownMenuItem>
                {!home.isDemo && (
                  <DropdownMenuItem onSelect={() => setDialog("bell")}>
                    <BellIcon /> Notifications
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => setDialog("pin")}>
                  <KeyRoundIcon /> Change chat PIN
                </DropdownMenuItem>
                {home.isOwner && (
                  <DropdownMenuItem asChild>
                    <Link href={`${basePath}/chat/super-admin`}>
                      <ShieldCheckIcon /> Super admin access
                    </Link>
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        {!home.isDemo && <NotificationsBanner />}
        <ChatList home={home} me={me} chosen={chosen} />
      </div>
      <div className={cn("min-h-0 min-w-0", !chosen && "hidden md:block")}>
        {groupId ? (
          <GroupThread
            key={groupId}
            groupId={groupId}
            home={home}
            me={me}
            adminKey={adminKey}
          />
        ) : personId ? (
          <DirectThread
            key={personId}
            personId={personId}
            home={home}
            me={me}
            adminKey={adminKey}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
            <LockIcon className="size-5" />
            <p>Choose a person or a group on the left.</p>
            <EncryptionNote />
          </div>
        )}
      </div>
      <ChangePinDialog salt={salt} open={dialog === "pin"} onClose={close} />
      <NotificationsDialog open={dialog === "bell"} onClose={close} />
      <NewGroupDialog people={home.people} open={dialog === "group"} onClose={close} />
      {home.me && (
        <MyProfileDialog person={home.me} open={dialog === "profile"} onClose={close} />
      )}
    </div>
  )
}
