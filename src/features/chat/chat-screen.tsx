"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import {
  BellIcon,
  CircleUserIcon,
  EllipsisVerticalIcon,
  FlagIcon,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { openLock, showSecurity, useChatLock, watchLock } from "@/stores/chat-lock"
import type { Entry, Home, Me } from "./chat-device"
import { ChatList } from "./chat-list"
import { EncryptionNote } from "./encryption-note"
import { DirectThread, GroupThread } from "./chat-thread"
import { CommunityList } from "./community-list"
import { NewGroupDialog } from "./group-dialogs"
import { JoinByLink } from "./meetings/join-by-link"
import { MeetingsList } from "./meetings/meetings-list"
import { useMyKeys } from "./my-keys"
import { MyProfileDialog } from "./my-profile"
import { NotificationsDialog } from "./notifications"
import { Locked } from "./pin-form"
import { ChatBanner, SecurityDialog } from "./security"
import { StatusList } from "./status-list"
import { StatusViewer } from "./status-viewer"
import { useChatHome } from "./use-chat"

/** Opens at once. The keys of this device are made by themselves, see my-keys.ts. */
export function ChatScreen() {
  const home = useChatHome()
  const me = useMyKeys(home.data?.chatHome)
  const isOpen = useChatLock((lock) => lock.isOpen)
  useEffect(watchLock, [])
  if (home.isPending) return <Skeleton className="h-96" />
  if (!home.data) return <LoadError error={home.error} onRetry={() => home.refetch()} />
  const { adminKey, isOwner, mine, pin } = home.data.chatHome
  if (me.isError) return <LoadError error={me.error} onRetry={() => me.refetch()} />
  if (!adminKey && !isOwner) return <NotSwitchedOn />
  // For a moment, the first time.
  if (!adminKey || !mine || !me.data) return <Skeleton className="h-96" />
  if (pin?.locksAll && !isOpen)
    return (
      <div className="h-96">
        <Locked title="Your chat is locked" salt={pin.salt} onOpen={() => openLock()} />
      </div>
    )
  return <Chats home={home.data.chatHome} me={me.data} adminKey={adminKey} />
}

const NotSwitchedOn = () => (
  <ListEmpty
    title="Chat starts soon"
    hint="It opens by itself as soon as the owner of your company has opened Bizora."
  />
)

function Chats({
  home,
  me,
  adminKey,
}: {
  home: Home
  me: Me
  adminKey: NonNullable<Home["adminKey"]>
}) {
  const { basePath } = useWorkspace()
  const search = useSearchParams()
  const personId = search.get("with")
  // The link of a meeting. Whoever is in it already goes straight there.
  const linkId = search.get("meeting")
  const isInvited = home.chats.some((chat) => chat.id === linkId)
  const groupId = search.get("group") ?? (isInvited ? linkId : null)
  const statusId = search.get("status")
  const chosen = groupId ?? personId ?? statusId ?? linkId
  const own = home.chats.filter(({ kind }) => kind === "direct" || kind === "group")
  const community = home.chats.filter(
    ({ kind }) => kind === "place" || kind === "channel"
  )
  const meetings = home.chats.filter(({ kind }) => kind === "meeting")
  const asked = search.get("tab")
  const [tab, setTab] = useState(() =>
    statusId || asked === "status"
      ? "status"
      : asked === "community" || community.some((chat) => chat.id === groupId)
        ? "community"
        : asked === "meetings" || linkId || meetings.some((chat) => chat.id === groupId)
          ? "meetings"
          : "chats"
  )
  const newIn = (chats: Entry[]) =>
    chats.reduce((sum, chat) => sum + (chat.muted ? 0 : chat.unread), 0)
  const newStatuses = home.statuses.filter((status) => status.unseen > 0).length
  const [dialog, setDialog] = useState<"group" | "profile" | "bell" | null>(null)
  const close = () => setDialog(null)
  const openedChats = useChatLock((lock) => lock.opened)
  const lockedChat = home.chats.find(
    (chat) =>
      chat.locked &&
      !openedChats.has(chat.id) &&
      (groupId
        ? chat.id === groupId
        : chat.personId !== null && chat.personId === personId)
  )
  return (
    <div className="grid h-[calc(100svh-5.5rem)] min-h-96 overflow-hidden rounded-xl border bg-card md:h-[calc(100svh-8rem)] md:grid-cols-[21rem_minmax(0,1fr)]">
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
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Chat settings"
                  className="relative"
                >
                  <EllipsisVerticalIcon />
                  {home.reports > 0 && (
                    <span className="absolute top-1 right-1 size-2 rounded-full bg-primary" />
                  )}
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
                <DropdownMenuItem onSelect={() => showSecurity(true)}>
                  <LockIcon /> Security
                </DropdownMenuItem>
                {home.isOwner && (
                  <DropdownMenuItem asChild>
                    <Link href={`${basePath}/chat/super-admin`}>
                      <ShieldCheckIcon /> Super admin access
                    </Link>
                  </DropdownMenuItem>
                )}
                {home.isOwner && (
                  <DropdownMenuItem asChild>
                    <Link href={`${basePath}/settings/chat`}>
                      <FlagIcon /> Chat rules
                      {home.reports > 0 && (
                        <span className="ml-auto text-xs font-medium text-primary">
                          {home.reports} reported
                        </span>
                      )}
                    </Link>
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        <ChatBanner home={home} me={me} />
        <Tabs value={tab} onValueChange={setTab} className="min-h-0 flex-1 gap-0">
          <TabsList className="mx-3 mt-2 w-auto">
            <Tab value="chats" count={newIn(own)}>
              Chats
            </Tab>
            <Tab value="status" count={newStatuses}>
              Status
            </Tab>
            <Tab value="community" count={newIn(community)}>
              Community
            </Tab>
            <Tab value="meetings" count={newIn(meetings)}>
              Meetings
            </Tab>
          </TabsList>
          <TabsContent value="chats" className="flex min-h-0 flex-col">
            <ChatList home={home} me={me} chats={own} chosen={chosen} />
          </TabsContent>
          <TabsContent value="status" className="flex min-h-0 flex-col">
            <StatusList home={home} me={me} adminKey={adminKey} chosen={chosen} />
          </TabsContent>
          <TabsContent value="community" className="flex min-h-0 flex-col">
            <CommunityList home={home} me={me} chats={community} chosen={chosen} />
          </TabsContent>
          <TabsContent value="meetings" className="flex min-h-0 flex-col">
            <MeetingsList home={home} chosen={chosen} />
          </TabsContent>
        </Tabs>
      </div>
      <div className={cn("min-h-0 min-w-0", !chosen && "hidden md:block")}>
        {statusId && !groupId && !personId ? (
          <StatusViewer
            key={statusId}
            chatId={statusId}
            home={home}
            me={me}
            adminKey={adminKey}
          />
        ) : lockedChat && home.pin ? (
          <Locked
            key={lockedChat.id}
            title={`${lockedChat.name} is locked`}
            salt={home.pin.salt}
            onOpen={() => openLock(lockedChat.id)}
          />
        ) : groupId ? (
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
        ) : linkId ? (
          <JoinByLink key={linkId} chatId={linkId} />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
            <LockIcon className="size-5" />
            <p>Choose a person or a group on the left.</p>
            <EncryptionNote />
          </div>
        )}
      </div>
      <SecurityDialog home={home} me={me} />
      <NotificationsDialog open={dialog === "bell"} onClose={close} />
      <NewGroupDialog people={home.people} open={dialog === "group"} onClose={close} />
      {home.me && (
        <MyProfileDialog person={home.me} open={dialog === "profile"} onClose={close} />
      )}
    </div>
  )
}

function Tab({
  value,
  count,
  children,
}: {
  value: string
  count: number
  children: React.ReactNode
}) {
  return (
    <TabsTrigger value={value} className="px-1.5 text-xs">
      {children}
      {count > 0 && (
        <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[0.625rem] font-medium text-primary-foreground">
          {count}
          <span className="sr-only"> new</span>
        </span>
      )}
    </TabsTrigger>
  )
}
