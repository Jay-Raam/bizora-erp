"use client"

import { useState } from "react"
import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query"
import { toast } from "sonner"
import { BackLink } from "@/components/common/back-link"
import { ConfirmButton } from "@/components/common/confirm-button"
import { DividedList } from "@/components/common/divided-list"
import { ListEmpty } from "@/components/common/list-empty"
import { LoadError } from "@/components/common/load-error"
import { PageHeader } from "@/components/common/page-header"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AllChatsDocument,
  ChatSpaceDocument,
  OpenChatAsAdminDocument,
  OpenedChatDocument,
  type AllChatsQuery,
  type OpenedChatQuery,
} from "@/graphql/generated/graphql"
import { ApiError, callApi, messageOf } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useRefresh } from "@/lib/use-change"
import { CHAT_SPACE, formatBytes } from "@/shared/chat/files"
import { openingReasonSchema } from "@/shared/chat/chat.schema"
import { keyContext, openChatKey } from "@/shared/chat/crypto"
import { formatDate } from "@/shared/dates"
import { dayOf, formatMoment } from "@/shared/moments"
import { openWith, type Opened, type Place } from "./chat-device"
import { MessageBubble } from "./message-bubble"
import { describeNote } from "./message-text"
import { openAdminKeys, renewAdminKey, useMyKeys, type AdminKeys } from "./my-keys"
import { useChatHome } from "./use-chat"

type Row = AllChatsQuery["allChats"][number]
/** The name of a group, or both people. */
const titleOf = ({ name, people }: Row) => name || people.join(" and ")
type OpenedChat = OpenedChatQuery["openedChat"]

export function SuperAdminScreen() {
  const { basePath, settings } = useWorkspace()
  const { at } = settings
  const chats = useApi(AllChatsDocument, { at })
  const [chosen, setChosen] = useState<Row | null>(null)
  if (chats.isPending) return <Skeleton className="h-96" />
  if (chats.isError)
    return <LoadError error={chats.error} onRetry={() => chats.refetch()} />
  const rows = chats.data.allChats
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div>
        <BackLink href={`${basePath}/chat`}>Chat</BackLink>
        <PageHeader
          title="Super admin access"
          description="Opening a chat takes your authenticator app and a reason. Each opening is written in the history."
        />
      </div>
      {rows.length === 0 ? (
        <ListEmpty
          title="No chats yet"
          hint="They appear here as soon as somebody writes the first message."
        />
      ) : (
        <DividedList>
          {rows.map((row) => (
            <Item key={row.id} className="px-1 py-3">
              <ItemContent className="min-w-0">
                <ItemTitle>{titleOf(row)}</ItemTitle>
                <ItemDescription>
                  {row.name && `${row.people.join(", ")}. `}
                  {row.messages} {row.messages === 1 ? "message" : "messages"}, last on{" "}
                  {formatMoment(row.lastAt)}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button variant="outline" size="sm" onClick={() => setChosen(row)}>
                  Open
                </Button>
              </ItemActions>
            </Item>
          ))}
        </DividedList>
      )}
      <SpaceUsed />
      <AdminKeyPart />
      <Sheet open={chosen !== null} onOpenChange={(open) => !open && setChosen(null)}>
        <SheetContent className="w-full sm:max-w-xl">
          <SheetHeader>
            <SheetTitle className="text-lg">{chosen && titleOf(chosen)}</SheetTitle>
            <SheetDescription>You can read here, not write.</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
            {chosen && <OneChat key={chosen.id} at={at} chatId={chosen.id} />}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}

function SpaceUsed() {
  const { at } = useWorkspace().settings
  const used = useApi(ChatSpaceDocument, { at }).data?.chatSpace
  if (used === undefined) return null
  return (
    <section className="flex flex-col gap-3 border-t pt-6 text-sm">
      <h2 className="text-lg font-semibold tracking-tight">Files</h2>
      <Progress aria-label="Space used" value={(used / CHAT_SPACE) * 100} />
      <p className="text-muted-foreground">
        Photos, files and voice notes take {used === 0 ? "no space" : formatBytes(used)}{" "}
        of {formatBytes(CHAT_SPACE)}. Deleting a message frees the space of its file.
      </p>
    </section>
  )
}

/** Only when the devices that could open the chats are lost. */
function AdminKeyPart() {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const me = useMyKeys(useChatHome().data?.chatHome).data
  const keys = useQuery({
    queryKey: ["super admin keys here", at.organisation, me?.keysId, me?.sets.size],
    enabled: me !== undefined,
    queryFn: async () => (await openAdminKeys(at, me!)).size,
    networkMode: "always",
  })
  const renew = useMutation({
    mutationFn: () => renewAdminKey(at, me!),
    onSuccess: async () => {
      toast.success("New key made")
      await refresh()
    },
    onError: (error) => toast.error(messageOf(error)),
  })
  if (keys.data !== 0) return null
  return (
    <section className="flex flex-col items-start gap-3 border-t pt-6 text-sm">
      <h2 className="text-lg font-semibold tracking-tight">
        This device cannot open chats
      </h2>
      <p className="text-muted-foreground">
        The key is on the device where you first opened Bizora. Open the chat there and
        press Show them, or use your chat PIN here. If that device is lost and you had no
        PIN, make a new key. It opens messages from now on, not those of before.
      </p>
      <ConfirmButton
        variant="outline"
        label="Make a new key"
        title="Make a new key?"
        description="Use this only when the other device is lost. The old key does not open messages that are written from now on."
        confirmLabel="Make a new key"
        disabled={renew.isPending}
        onConfirm={() => renew.mutate()}
      />
    </section>
  )
}

function OneChat({ at, chatId }: { at: Place; chatId: string }) {
  const [reason, setReason] = useState("")
  const me = useMyKeys(useChatHome().data?.chatHome).data
  const open = useMutation({
    mutationFn: async () => {
      const checked = openingReasonSchema.safeParse(reason)
      if (!checked.success)
        throw new ApiError(checked.error.issues[0].message, "INVALID", "reason")
      // First the key, so that an opening that cannot work does not end up in the history.
      const keys = me ? await openAdminKeys(at, me) : null
      if (!keys?.size)
        throw new ApiError(
          "This device does not have the key. See below the list.",
          "INVALID"
        )
      await callApi(OpenChatAsAdminDocument, { at, id: chatId, reason: checked.data })
      return keys
    },
  })
  if (open.data) return <ReadChat at={at} chatId={chatId} keys={open.data} />
  const field = open.error instanceof ApiError ? open.error.field : undefined
  const errorAt = (name: string | undefined) =>
    open.isError && field === name && <FieldError>{messageOf(open.error)}</FieldError>
  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        open.mutate()
      }}
    >
      <Field data-invalid={field === "reason"}>
        <FieldLabel htmlFor="opening-reason">Why do you open this chat?</FieldLabel>
        <Textarea
          id="opening-reason"
          rows={3}
          maxLength={500}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
        <FieldDescription>It stays in the history, with your name.</FieldDescription>
        {errorAt("reason")}
      </Field>
      {errorAt(undefined)}
      <SubmitButton size="default" className="self-start" pending={open.isPending}>
        Open this chat
      </SubmitButton>
    </form>
  )
}

async function openPage(chatId: string, page: OpenedChat, keys: AdminKeys) {
  const opened = await Promise.all(
    page.messages.map(async (message): Promise<[string, Opened]> => {
      if (message.sealed === null) return [message.id, { state: "deleted" }]
      const key = page.keys.find(({ version }) => version === message.version)
      const mine = key && keys.get(key.adminKeyId)
      if (!mine) return [message.id, { state: "closed" }]
      const context = keyContext(chatId, key.version, key.adminKeyId)
      return [
        message.id,
        await openChatKey(key.sealed, mine, key.makerSigningKey, context).then(
          (ready) => openWith(chatId, message, ready),
          () => ({ state: "broken" }) as const
        ),
      ]
    })
  )
  return Object.fromEntries(opened)
}

function ReadChat({ at, chatId, keys }: { at: Place; chatId: string; keys: AdminKeys }) {
  const query = useInfiniteQuery({
    queryKey: ["OpenedChat", at, chatId],
    queryFn: async ({ pageParam }) =>
      (await callApi(OpenedChatDocument, { at, id: chatId, before: pageParam }))
        .openedChat,
    initialPageParam: null as string | null,
    getNextPageParam: (page) => (page.hasMore ? page.messages.at(-1)!.id : null),
    gcTime: 0,
  })
  const pages = query.data?.pages ?? []
  const texts = useQuery({
    queryKey: ["opened as super admin", chatId, pages.length],
    enabled: pages.length > 0,
    queryFn: async () =>
      Object.assign(
        {},
        ...(await Promise.all(pages.map((page) => openPage(chatId, page, keys))))
      ) as Record<string, Opened>,
    networkMode: "always",
    placeholderData: (before) => before,
    gcTime: 0,
  }).data
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  if (!texts) return <Skeleton className="h-60" />
  const nameOf = (id: string) =>
    pages[0].people.find((person) => person.id === id)?.name ?? "Someone who left"
  const messages = pages.flatMap((page) => page.messages).toReversed()
  return (
    <div className="flex flex-col gap-1.5">
      {query.hasNextPage && (
        <Button
          variant="outline"
          size="sm"
          className="mx-auto mb-2"
          disabled={query.isFetchingNextPage}
          onClick={() => query.fetchNextPage()}
        >
          Show earlier messages
        </Button>
      )}
      {messages.map((message, index) => {
        const before = messages[index - 1]
        const day = dayOf(message.sentAt)
        const isNewDay = !before || dayOf(before.sentAt) !== day
        return (
          <div key={message.id} className="contents">
            {isNewDay && (
              <p className="my-3 text-center text-xs font-medium text-muted-foreground">
                {formatDate(day)}
              </p>
            )}
            {(isNewDay || before.senderId !== message.senderId) && !message.note && (
              <p className="mt-2 text-xs font-medium">{nameOf(message.senderId)}</p>
            )}
            {message.note ? (
              <p className="my-1 text-center text-xs text-muted-foreground">
                {describeNote(message, nameOf)}
              </p>
            ) : (
              <MessageBubble
                author={nameOf(message.senderId)}
                sentAt={message.sentAt}
                isEdited={message.editedAt !== null}
                opened={texts[message.id]}
                tick={null}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}
