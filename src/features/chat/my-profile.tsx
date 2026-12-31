"use client"

import { useRef, useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  RemoveChatPhotoDocument,
  SaveChatAboutDocument,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { sendRequest, toForm } from "@/lib/send-form"
import { useChange, useRefresh } from "@/lib/use-change"
import { PHOTO_SIZE } from "@/shared/chat/chat.schema"
import { PersonAvatar } from "./chat-avatar"
import type { Person } from "./chat-device"
import { makeSquare } from "./pictures"

export function MyProfileDialog({
  person,
  open,
  onClose,
}: {
  person: Person
  open: boolean
  onClose: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>My profile</DialogTitle>
          <DialogDescription>
            Everybody in your company sees it. Your job and branch come from HR.
          </DialogDescription>
        </DialogHeader>
        <ProfileForm person={person} onClose={onClose} />
      </DialogContent>
    </Dialog>
  )
}

function ProfileForm({ person, onClose }: { person: Person; onClose: () => void }) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const input = useRef<HTMLInputElement>(null)
  const [about, setAbout] = useState(person.about)
  const upload = useMutation({
    mutationFn: async (file: File) => {
      // Made small here, because photos of a phone are larger than an upload may be.
      const small = await makeSquare(file, 2 * PHOTO_SIZE)
      await sendRequest("/api/chat/photo", () =>
        toForm({ organisation: at.organisation, file: small })
      )
    },
    onSuccess: async () => {
      toast.success("Photo saved")
      await refresh()
    },
    onError: (error) => toast.error(messageOf(error)),
  })
  const remove = useChange(RemoveChatPhotoDocument, "Photo removed")
  const save = useMutation({
    mutationFn: () => callApi(SaveChatAboutDocument, { at, about }),
    onSuccess: async () => {
      toast.success("Profile saved")
      onClose()
      await refresh()
    },
  })
  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        save.mutate()
      }}
    >
      <div className="flex flex-wrap items-center gap-4">
        <PersonAvatar person={person} className="size-20 text-xl" />
        <div className="flex flex-wrap gap-2">
          <Input
            ref={input}
            type="file"
            accept="image/png,image/jpeg"
            aria-label="Photo of me"
            className="hidden"
            onChange={(event) => {
              const [file] = event.target.files ?? []
              if (file) upload.mutate(file)
              event.target.value = ""
            }}
          />
          <Button
            type="button"
            variant="outline"
            disabled={upload.isPending}
            onClick={() => input.current?.click()}
          >
            {upload.isPending
              ? "Saving photo"
              : person.photo
                ? "Change photo"
                : "Add photo"}
          </Button>
          {person.photo && (
            <Button
              type="button"
              variant="ghost"
              disabled={remove.isPending}
              onClick={() => remove.mutate({ at })}
            >
              Remove photo
            </Button>
          )}
        </div>
      </div>
      <Field data-invalid={save.isError}>
        <FieldLabel htmlFor="about">About me</FieldLabel>
        <Input
          id="about"
          maxLength={140}
          value={about}
          onChange={(event) => setAbout(event.target.value)}
        />
        <FieldDescription>For example: At the Chennai desk until 6 pm</FieldDescription>
        {save.isError && <FieldError>{messageOf(save.error)}</FieldError>}
      </Field>
      <DialogFooter>
        <SubmitButton size="default" pending={save.isPending}>
          Save profile
        </SubmitButton>
      </DialogFooter>
    </form>
  )
}
