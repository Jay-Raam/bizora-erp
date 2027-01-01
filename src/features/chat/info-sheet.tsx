"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useMutation, useQuery } from "@tanstack/react-query"
import { EllipsisVerticalIcon, UserPlusIcon } from "lucide-react"
import { toast } from "sonner"
import { ConfirmButton } from "@/components/common/confirm-button"
import { SubmitButton } from "@/components/common/submit-button"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  ChatDocument,
  RenameChatGroupDocument,
  SetChatGroupAdminDocument,
  TakeFromChatGroupDocument,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useRefresh } from "@/lib/use-change"
import { securityCode, type PublicKeys } from "@/shared/chat/crypto"
import { formatMoment } from "@/shared/moments"
import { useChatLine } from "@/stores/chat-line"
import { describeAvailability } from "./availability"
import { GroupAvatar, PersonAvatar } from "./chat-avatar"
import type { Chat, Entry, Person } from "./chat-device"
import { AddPeopleDialog } from "./group-dialogs"
import { PlaceOf } from "./people-picker"
import { useIsOnline } from "./use-chat"

type Props = { open: boolean; onClose: () => void }

export function PersonSheet({
  person,
  chatId,
  mine,
  open,
  onClose,
}: Props & { person: Person; chatId: string | undefined; mine: PublicKeys }) {
  const online = useIsOnline(person)
  const facts = [
    ["Job", person.job],
    ["Department", person.department],
    ["Branch", person.branch],
  ].filter(([, value]) => value)
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-sm">
        <SheetHeader className="items-center pt-10 text-center">
          <PersonAvatar person={person} className="size-28 text-3xl" />
          <SheetTitle className="mt-3 text-xl">{person.name}</SheetTitle>
          <SheetDescription>
            {online
              ? "Online"
              : person.seenAt
                ? `Last seen ${formatMoment(person.seenAt)}`
                : "Offline"}
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-6 px-4 pb-6 text-sm">
          {describeAvailability(person) && (
            <p className="text-center font-medium">{describeAvailability(person)}</p>
          )}
          {person.about && <p className="text-center break-words">{person.about}</p>}
          {facts.length > 0 && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 border-t pt-4">
              {facts.map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="break-words">{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {chatId && <SecurityCode chatId={chatId} personId={person.id} mine={mine} />}
        </div>
      </SheetContent>
    </Sheet>
  )
}

/** The same on both sides, unless somebody put false keys in between. */
function SecurityCode({
  chatId,
  personId,
  mine,
}: {
  chatId: string
  personId: string
  mine: PublicKeys
}) {
  const { at } = useWorkspace().settings
  const theirs = useApi(ChatDocument, { at, id: chatId }).data?.chat.receivers.find(
    (one) => one.userId === personId
  )
  const code = useQuery({
    queryKey: ["security code", mine.signingKey, theirs?.signingKey],
    enabled: theirs !== undefined,
    queryFn: () => securityCode(mine, theirs!),
    networkMode: "always",
  }).data
  if (!code) return null
  return (
    <section className="border-t pt-4">
      <h3 className="font-medium">Security code</h3>
      <p className="mt-2 rounded-lg bg-muted px-3 py-2 text-center leading-relaxed tabular-nums">
        {code}
      </p>
      <p className="mt-2 text-muted-foreground">
        Compare it with the one on their screen. When both are the same, nobody has put
        false keys between you. It changes when one of you forgets the chat PIN and makes
        a new one.
      </p>
    </section>
  )
}

export function GroupSheet({
  entry,
  chat,
  people,
  myId,
  open,
  onClose,
}: Props & { entry: Entry; chat: Chat | undefined; people: Person[]; myId: string }) {
  const { basePath, settings, user } = useWorkspace()
  const { at } = settings
  const router = useRouter()
  const refresh = useRefresh()
  const tell = useChatLine((line) => line.tell)
  const [adding, setAdding] = useState(false)
  const members = chat?.members ?? []
  /** Made by people. The others are of the community. */
  const isMeeting = entry.kind === "meeting"
  const isOwnGroup = entry.kind === "group" || isMeeting
  const what = isMeeting ? "meeting" : "group"
  const ids = members.map((member) => member.userId)
  const change = useMutation({
    mutationFn: async ({ run }: { run: () => Promise<unknown>; done: string }) => run(),
    onSuccess: async (_, { done }) => {
      // Also to somebody who was just taken out, so that the group leaves their list.
      tell({ type: "news", chat: entry.id, to: ids })
      toast.success(done)
      await refresh()
    },
    onError: (error) => toast.error(messageOf(error)),
  })
  const take = (personId: string, done: string, after?: () => void) =>
    change.mutate(
      {
        run: () => callApi(TakeFromChatGroupDocument, { at, id: entry.id, personId }),
        done,
      },
      { onSuccess: after }
    )
  const setAdmin = (personId: string, isAdmin: boolean) =>
    change.mutate({
      run: () =>
        callApi(SetChatGroupAdminDocument, { at, id: entry.id, personId, isAdmin }),
      done: "Saved",
    })
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        className="w-full overflow-y-auto sm:max-w-sm"
        // Otherwise the name is chosen, and a phone shows its keyboard.
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <SheetHeader className="items-center pt-10 text-center">
          <GroupAvatar kind={entry.kind} className="size-20" />
          <SheetTitle className="mt-3 text-xl break-words">{entry.name}</SheetTitle>
          <SheetDescription>
            {members.length} {members.length === 1 ? "person" : "people"}
            {!isOwnGroup && ". Who is here follows your team by itself."}
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-6 px-4 pb-6 text-sm">
          {chat?.iAmAdmin && !isMeeting && (
            <RenameForm
              key={entry.name}
              name={entry.name}
              pending={change.isPending}
              onSave={(name) =>
                change.mutate({
                  run: () => callApi(RenameChatGroupDocument, { at, id: entry.id, name }),
                  done: "Group renamed",
                })
              }
            />
          )}
          <section>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="font-medium">People</h3>
              {chat?.iAmAdmin && isOwnGroup && (
                <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
                  <UserPlusIcon /> Add people
                </Button>
              )}
            </div>
            <ul className="divide-y rounded-lg border">
              {members.map(({ userId, isAdmin }) => {
                const person = people.find((one) => one.id === userId)
                const isMe = userId === myId
                const name = isMe ? user.name : (person?.name ?? "Someone who left")
                return (
                  <li key={userId} className="flex items-center gap-3 px-3 py-2">
                    <PersonAvatar person={person} name={name} className="size-8" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">
                        {name}
                        {isMe && " (you)"}
                      </span>
                      {person && <PlaceOf person={person} />}
                    </span>
                    {isAdmin && (
                      <Badge variant="secondary">{isOwnGroup ? "Admin" : "Writes"}</Badge>
                    )}
                    {!isMe && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`More for ${name}`}
                          >
                            <EllipsisVerticalIcon />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-52">
                          <DropdownMenuItem asChild>
                            <Link href={`${basePath}/chat?with=${userId}`}>
                              Write to {name}
                            </Link>
                          </DropdownMenuItem>
                          {chat?.iAmAdmin && (
                            <>
                              <DropdownMenuItem
                                onSelect={() => setAdmin(userId, !isAdmin)}
                              >
                                {isOwnGroup
                                  ? isAdmin
                                    ? "Take admin away"
                                    : "Make admin"
                                  : isAdmin
                                    ? "No longer writes here"
                                    : "May write here"}
                              </DropdownMenuItem>
                              {isOwnGroup && (
                                <DropdownMenuItem
                                  variant="destructive"
                                  onSelect={() => take(userId, `${name} was taken out`)}
                                >
                                  Take out of the {what}
                                </DropdownMenuItem>
                              )}
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
          {isOwnGroup && (
            <ConfirmButton
              variant="outline"
              className="self-start"
              label={`Leave ${what}`}
              title={`Leave ${entry.name}?`}
              description={`The ${what} goes out of your list, also its old messages. An admin can add you again.`}
              confirmLabel={`Leave ${what}`}
              disabled={change.isPending}
              onConfirm={() =>
                take(myId, `You left the ${what}`, () => router.push(`${basePath}/chat`))
              }
            />
          )}
        </div>
        <AddPeopleDialog
          chatId={entry.id}
          people={people}
          members={ids}
          open={adding}
          onClose={() => setAdding(false)}
        />
      </SheetContent>
    </Sheet>
  )
}

function RenameForm({
  name,
  pending,
  onSave,
}: {
  name: string
  pending: boolean
  onSave: (name: string) => void
}) {
  const [text, setText] = useState(name)
  const isShort = text.trim().length < 2
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (!isShort) onSave(text.trim())
      }}
    >
      <Field data-invalid={isShort}>
        <FieldLabel htmlFor="rename-group">Group name</FieldLabel>
        <div className="flex gap-2">
          <Input
            id="rename-group"
            maxLength={60}
            value={text}
            aria-invalid={isShort}
            onChange={(event) => setText(event.target.value)}
          />
          <SubmitButton
            size="default"
            variant="outline"
            pending={pending}
            disabled={pending || isShort || text.trim() === name}
          >
            Rename
          </SubmitButton>
        </div>
        {isShort && <FieldError>Give the group a name.</FieldError>}
      </Field>
    </form>
  )
}
