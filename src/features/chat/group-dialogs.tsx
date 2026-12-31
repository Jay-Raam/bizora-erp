"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { useMutation } from "@tanstack/react-query"
import { SubmitButton } from "@/components/common/submit-button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AddToChatGroupDocument,
  CreateChatGroupDocument,
} from "@/graphql/generated/graphql"
import { ApiError, callApi, messageOf } from "@/lib/api"
import { useRefresh } from "@/lib/use-change"
import { groupNameSchema, groupPeopleSchema } from "@/shared/chat/chat.schema"
import { useChatLine } from "@/stores/chat-line"
import type { Person } from "./chat-device"
import { PeoplePicker } from "./people-picker"

type Props = { open: boolean; onClose: () => void }

export function NewGroupDialog({ people, open, onClose }: Props & { people: Person[] }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New group</DialogTitle>
          <DialogDescription>
            You are its admin. Messages in it are end-to-end encrypted. Its name is not.
          </DialogDescription>
        </DialogHeader>
        <NewGroupForm people={people} onClose={onClose} />
      </DialogContent>
    </Dialog>
  )
}

function readFirst<Value>(
  schema: {
    safeParse: (value: unknown) => {
      success: boolean
      data?: Value
      error?: { issues: { message: string }[] }
    }
  },
  value: unknown,
  field: string
): Value {
  const result = schema.safeParse(value)
  if (!result.success)
    throw new ApiError(result.error!.issues[0].message, "INVALID", field)
  return result.data as Value
}

function NewGroupForm({ people, onClose }: { people: Person[]; onClose: () => void }) {
  const { basePath, settings } = useWorkspace()
  const { at } = settings
  const router = useRouter()
  const refresh = useRefresh()
  const tell = useChatLine((line) => line.tell)
  const [name, setName] = useState("")
  const [chosen, setChosen] = useState<string[]>([])
  const create = useMutation({
    mutationFn: () =>
      callApi(CreateChatGroupDocument, {
        at,
        name: readFirst(groupNameSchema, name, "name"),
        people: readFirst(groupPeopleSchema, chosen, "people"),
      }),
    onSuccess: async ({ createChatGroup }) => {
      tell({ type: "news", chat: createChatGroup, to: chosen })
      onClose()
      await refresh()
      router.push(`${basePath}/chat?group=${createChatGroup}`)
    },
  })
  const field = create.error instanceof ApiError ? create.error.field : undefined
  return (
    <form
      noValidate
      className="flex min-w-0 flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        create.mutate()
      }}
    >
      <Field data-invalid={field === "name"}>
        <FieldLabel htmlFor="group-name">Group name</FieldLabel>
        <Input
          id="group-name"
          maxLength={60}
          value={name}
          aria-invalid={field === "name"}
          onChange={(event) => setName(event.target.value)}
        />
        {field === "name" && <FieldError>{messageOf(create.error)}</FieldError>}
      </Field>
      <PeoplePicker people={people} chosen={chosen} onChange={setChosen} />
      {create.isError && field !== "name" && (
        <FieldError>{messageOf(create.error)}</FieldError>
      )}
      <DialogFooter>
        <SubmitButton size="default" pending={create.isPending}>
          Make group
        </SubmitButton>
      </DialogFooter>
    </form>
  )
}

export function AddPeopleDialog({
  chatId,
  people,
  members,
  open,
  onClose,
}: Props & { chatId: string; people: Person[]; members: string[] }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add people</DialogTitle>
          <DialogDescription>
            They see messages from now on, not the ones from before.
          </DialogDescription>
        </DialogHeader>
        <AddPeopleForm
          chatId={chatId}
          people={people.filter((person) => !members.includes(person.id))}
          members={members}
          onClose={onClose}
        />
      </DialogContent>
    </Dialog>
  )
}

function AddPeopleForm({
  chatId,
  people,
  members,
  onClose,
}: {
  chatId: string
  people: Person[]
  members: string[]
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const tell = useChatLine((line) => line.tell)
  const [chosen, setChosen] = useState<string[]>([])
  const add = useMutation({
    mutationFn: () =>
      callApi(AddToChatGroupDocument, {
        at,
        id: chatId,
        people: readFirst(groupPeopleSchema, chosen, "people"),
      }),
    onSuccess: async () => {
      tell({ type: "news", chat: chatId, to: [...members, ...chosen] })
      onClose()
      await refresh()
    },
  })
  return (
    <form
      noValidate
      className="flex min-w-0 flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        add.mutate()
      }}
    >
      <PeoplePicker people={people} chosen={chosen} onChange={setChosen} />
      {add.isError && <FieldError>{messageOf(add.error)}</FieldError>}
      <DialogFooter>
        <SubmitButton size="default" pending={add.isPending}>
          Add to the group
        </SubmitButton>
      </DialogFooter>
    </form>
  )
}
