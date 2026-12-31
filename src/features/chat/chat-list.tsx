import { useState } from "react"
import Link from "next/link"
import { SearchIcon } from "lucide-react"
import { cn } from "cn"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { formatDayMonth, todayInIndia } from "@/shared/dates"
import { dayOf, formatClock } from "@/shared/moments"
import type { Home, Me } from "./chat-device"
import { describeOpened } from "./message-text"
import { useIsOnline, useIsTyping, useOpened } from "./use-chat"

type Entry = Home["chats"][number]
type Person = Home["people"][number]

export function ChatList({
  home,
  me,
  chosen,
}: {
  home: Home
  me: Me
  chosen: string | null
}) {
  const [search, setSearch] = useState("")
  const matches = ({ name }: { name: string }) =>
    name.toLowerCase().includes(search.trim().toLowerCase())
  const personOf = (id: string) => home.people.find((person) => person.id === id)
  const chats = home.chats.filter(matches)
  const others = home.people.filter(
    (person) => matches(person) && !home.chats.some((chat) => chat.personId === person.id)
  )
  return (
    <>
      <div className="p-3">
        <InputGroup>
          <InputGroupInput
            type="search"
            aria-label="Search people"
            placeholder="Search people"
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
              <Row
                personId={chat.personId}
                name={chat.name}
                person={personOf(chat.personId)}
                chatId={chat.id}
                isChosen={chat.personId === chosen}
                unread={chat.unread}
                time={shortTime(chat.last.sentAt)}
              >
                <LastMessage chat={chat} me={me} />
              </Row>
            </li>
          ))}
        </ul>
        {others.length > 0 && (
          <>
            <h2 className="px-2 pt-4 pb-1 text-xs font-medium text-muted-foreground">
              Others in the team
            </h2>
            <ul>
              {others.map((person: Person) => (
                <li key={person.id}>
                  <Row
                    personId={person.id}
                    name={person.name}
                    person={person}
                    isChosen={person.id === chosen}
                  >
                    {person.ready ? "Say hello" : "Has not opened chat yet"}
                  </Row>
                </li>
              ))}
            </ul>
          </>
        )}
        {chats.length + others.length === 0 && (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">
            {search ? "Nobody with that name." : "Nobody else is in the team yet."}
          </p>
        )}
      </nav>
    </>
  )
}

function shortTime(iso: string) {
  const day = dayOf(iso)
  return day === todayInIndia() ? formatClock(iso) : formatDayMonth(day)
}

function LastMessage({ chat, me }: { chat: Entry; me: Me }) {
  const opened = useOpened(chat.id, [chat.last], chat.key ? [chat.key] : [], me)
  const mine = chat.last.senderId !== chat.personId
  return `${mine ? "You: " : ""}${describeOpened(opened[chat.last.id])}`
}

function Row({
  personId,
  name,
  person,
  chatId,
  isChosen,
  unread = 0,
  time,
  children,
}: {
  personId: string
  name: string
  person: Person | undefined
  chatId?: string
  isChosen: boolean
  unread?: number
  time?: string
  children: React.ReactNode
}) {
  const { basePath } = useWorkspace()
  const online = useIsOnline(person)
  const isTyping = useIsTyping(chatId, personId)
  return (
    <Link
      href={`${basePath}/chat?with=${personId}`}
      aria-current={isChosen ? "page" : undefined}
      className={cn(
        "flex items-center gap-3 rounded-lg px-2 py-2.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
        isChosen && "bg-muted"
      )}
    >
      <PersonAvatar name={name} online={online} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate text-sm font-medium">{name}</span>
          {time && <span className="shrink-0 text-xs text-muted-foreground">{time}</span>}
        </span>
        <span className="flex items-center justify-between gap-2">
          <span
            className={cn(
              "truncate text-sm text-muted-foreground",
              unread > 0 && "font-medium text-foreground"
            )}
          >
            {isTyping ? "typing…" : children}
          </span>
          {unread > 0 && (
            <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-medium text-primary-foreground">
              {unread}
              <span className="sr-only"> unread</span>
            </span>
          )}
        </span>
      </span>
    </Link>
  )
}

export function PersonAvatar({ name, online }: { name: string; online: boolean }) {
  const initials = name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase()
  return (
    <Avatar size="lg">
      <AvatarFallback className="bg-secondary text-secondary-foreground">
        {initials}
      </AvatarFallback>
      {online && (
        <span
          role="img"
          aria-label="Online"
          className="absolute right-0 bottom-0 z-10 size-3 rounded-full bg-primary ring-2 ring-card"
        />
      )}
    </Avatar>
  )
}
