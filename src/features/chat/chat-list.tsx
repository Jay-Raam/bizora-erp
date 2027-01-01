import { useState } from "react"
import Link from "next/link"
import { BellOffIcon, PinIcon, SearchIcon } from "lucide-react"
import { cn } from "cn"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { formatDayMonth, todayInIndia } from "@/shared/dates"
import { dayOf, formatClock } from "@/shared/moments"
import { GroupAvatar, PersonAvatar } from "./chat-avatar"
import type { Entry, Home, Me } from "./chat-device"
import { describeNote, describeOpened } from "./message-text"
import { useOpened, useTyping } from "./use-chat"

export function ChatList({
  home,
  me,
  chats: all,
  chosen,
}: {
  home: Home
  me: Me
  /** Without those of the community. */
  chats: Entry[]
  /** The person or the group that is open. */
  chosen: string | null
}) {
  const [search, setSearch] = useState("")
  const matches = ({ name }: { name: string }) =>
    name.toLowerCase().includes(search.trim().toLowerCase())
  const chats = all.filter(matches)
  const others = home.people.filter(
    (person) => matches(person) && !home.chats.some((chat) => chat.personId === person.id)
  )
  return (
    <>
      <div className="p-3">
        <InputGroup>
          <InputGroupInput
            type="search"
            aria-label="Search people and groups"
            placeholder="Search people and groups"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
        </InputGroup>
      </div>
      <nav aria-label="Chats" className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <ul>
          {chats.map((chat) => (
            <li key={chat.id}>
              <EntryRow chat={chat} home={home} me={me} chosen={chosen} />
            </li>
          ))}
        </ul>
        {others.length > 0 && (
          <>
            <h2 className="px-2 pt-4 pb-1 text-xs font-medium text-muted-foreground">
              Others in the team
            </h2>
            <ul>
              {others.map((person) => (
                <li key={person.id}>
                  <Row
                    address={`with=${person.id}`}
                    name={person.name}
                    avatar={<PersonAvatar person={person} />}
                    isChosen={person.id === chosen}
                  >
                    {person.ready ? "Say hello" : "Has not opened Bizora yet"}
                  </Row>
                </li>
              ))}
            </ul>
          </>
        )}
        {chats.length + others.length === 0 && (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">
            {search
              ? "No person or group with that name."
              : "Nobody else is in the team yet."}
          </p>
        )}
      </nav>
    </>
  )
}

/** One chat in a list, with its last message. */
export function EntryRow({
  chat,
  home,
  me,
  chosen,
}: {
  chat: Entry
  home: Home
  me: Me
  chosen: string | null
}) {
  const { id, personId, name, kind } = chat
  const person = home.people.find((one) => one.id === personId)
  return (
    <Row
      address={personId ? `with=${personId}` : `group=${id}`}
      name={name}
      avatar={
        personId ? (
          <PersonAvatar person={person} name={name} />
        ) : (
          <GroupAvatar kind={kind} />
        )
      }
      isChosen={(personId ?? id) === chosen}
      chat={chat}
    >
      <LastMessage chat={chat} me={me} home={home} />
    </Row>
  )
}

function shortTime(iso: string) {
  const day = dayOf(iso)
  return day === todayInIndia() ? formatClock(iso) : formatDayMonth(day)
}

function LastMessage({ chat, me, home }: { chat: Entry; me: Me; home: Home }) {
  const { user } = useWorkspace()
  const typing = useTyping(chat.id)
  const { last } = chat
  const opened = useOpened(chat.id, [last], chat.key ? [chat.key] : [], me)
  const nameOf = (id: string) =>
    id === home.me?.id
      ? user.name
      : (home.people.find((person) => person.id === id)?.name ?? "Someone who left")
  if (typing.length > 0)
    return chat.kind !== "direct" ? `${nameOf(typing[0])} is typing…` : "typing…"
  if (chat.isNew) return "Nothing new since you joined"
  if (last.note) return describeNote(last, nameOf)
  if (chat.locked) return "Locked"
  const author =
    last.senderId === home.me?.id
      ? "You: "
      : chat.kind !== "direct"
        ? `${nameOf(last.senderId)}: `
        : ""
  return author + describeOpened(opened[last.id])
}

function Row({
  address,
  name,
  avatar,
  isChosen,
  chat,
  children,
}: {
  address: string
  name: string
  avatar: React.ReactNode
  isChosen: boolean
  /** Left out for somebody without a chat yet. */
  chat?: Entry
  children: React.ReactNode
}) {
  const { basePath } = useWorkspace()
  const unread = chat?.unread ?? 0
  return (
    <Link
      href={`${basePath}/chat?${address}`}
      aria-current={isChosen ? "page" : undefined}
      className={cn(
        "flex items-center gap-3 rounded-lg px-2 py-2.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
        isChosen && "bg-muted"
      )}
    >
      {avatar}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate text-sm font-medium">{name}</span>
          {chat && (
            <span className="shrink-0 text-xs text-muted-foreground">
              {shortTime(chat.last.sentAt)}
            </span>
          )}
        </span>
        <span className="flex items-center justify-between gap-2">
          <span
            className={cn(
              "truncate text-sm text-muted-foreground",
              unread > 0 && !chat?.muted && "font-medium text-foreground"
            )}
          >
            {children}
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
            {chat?.muted && (
              <BellOffIcon role="img" aria-label="Muted" className="size-3.5" />
            )}
            {chat?.pinned && (
              <PinIcon role="img" aria-label="Pinned" className="size-3.5" />
            )}
            {unread > 0 && (
              <span
                className={cn(
                  "flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-xs font-medium",
                  chat?.muted
                    ? "bg-secondary text-secondary-foreground"
                    : "bg-primary text-primary-foreground"
                )}
              >
                {unread}
                <span className="sr-only"> unread</span>
              </span>
            )}
          </span>
        </span>
      </span>
    </Link>
  )
}
