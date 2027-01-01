"use client"

import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { FieldError, FieldGroup } from "@/components/ui/field"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  ChangeChatPinDocument,
  OpenChatBackupDocument,
  SaveChatKeysDocument,
} from "@/graphql/generated/graphql"
import { ApiError, callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import { chatPinSchema } from "@/shared/chat/chat.schema"
import {
  lockKeys,
  makeKeys,
  proveKnowing,
  readyKeys,
  unlockKeys,
} from "@/shared/chat/crypto"
import type { Home, Place } from "./chat-device"
import { saveDeviceKeys } from "./device-store"

const newPin = z
  .object({ pin: chatPinSchema, repeat: z.string() })
  .refine(({ pin, repeat }) => pin === repeat, {
    path: ["repeat"],
    message: "The two are not the same.",
  })
const oldPin = z.string().min(1, "Enter your chat PIN.")

/** Card in the middle of the page, for the steps before the first chat. */
export function ChatStep({
  title,
  children,
}: {
  title: string
  children: React.ReactNode
}) {
  return (
    <section className="mx-auto mt-4 w-full max-w-md md:mt-10">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      <div className="mt-3 flex flex-col gap-5 text-sm">{children}</div>
    </section>
  )
}

/** Gets the errors as a value of their own: the form object is always the same one. */
function PinFields({
  register,
  errors,
}: {
  register: ReturnType<typeof useNewPin>["register"]
  errors: ReturnType<typeof useNewPin>["formState"]["errors"]
}) {
  return (
    <>
      <TextField
        label="New chat PIN"
        type="password"
        autoComplete="new-password"
        hint="At least 8 digits or letters. Not the same as your password."
        registration={register("pin")}
        error={errors.pin}
      />
      <TextField
        label="Repeat the PIN"
        type="password"
        autoComplete="new-password"
        registration={register("repeat")}
        error={errors.repeat}
      />
    </>
  )
}
const useNewPin = () =>
  useForm({ resolver: zodResolver(newPin), defaultValues: { pin: "", repeat: "" } })

/** Makes the keys of this person on this device. */
export function NewPin({
  forgotten,
  onBack,
}: {
  forgotten?: boolean
  onBack?: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const form = useNewPin()
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async ({ pin }) => {
    try {
      const { publicKeys, secret } = await makeKeys()
      const locked = await lockKeys(secret, pin)
      const { saveChatKeys } = await callApi(SaveChatKeysDocument, {
        at,
        values: { ...publicKeys, ...locked },
      })
      await saveDeviceKeys(saveChatKeys, await readyKeys(secret))
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })
  return (
    <ChatStep title={forgotten ? "Make a new chat PIN" : "Choose your chat PIN"}>
      <p className="text-muted-foreground">
        {forgotten
          ? "Your old messages cannot be opened again with a new PIN. New messages work as before."
          : "Your messages are encrypted. The PIN opens them when you use another phone or computer. Nobody can look it up for you, so keep it safe. This is a work chat: your company can open chats when it has a reason."}
      </p>
      <form noValidate onSubmit={submit}>
        <FieldGroup>
          <PinFields register={form.register} errors={errors} />
          <FieldError errors={[errors.root]} />
          <div className="flex gap-2">
            <SubmitButton size="default" pending={isSubmitting}>
              {forgotten ? "Start again with this PIN" : "Start chatting"}
            </SubmitButton>
            {onBack && (
              <Button type="button" variant="ghost" onClick={onBack}>
                Back
              </Button>
            )}
          </div>
        </FieldGroup>
      </form>
    </ChatStep>
  )
}

/** Fetches the locked keys and opens them here. The PIN itself is never sent. */
async function openWithPin(at: Place, salt: string, pin: string) {
  const proof = await proveKnowing(pin, salt)
  const { openChatBackup } = await callApi(OpenChatBackupDocument, { at, proof })
  try {
    return { proof, secret: await unlockKeys({ salt, backup: openChatBackup }, pin) }
  } catch {
    throw new ApiError("Your keys could not be opened with this PIN.", "INVALID", "pin")
  }
}

const enterPin = z.object({ pin: oldPin })

/** On a device that has not opened this person's chats before. */
export function EnterPin({
  mine,
  onOpen,
}: {
  mine: NonNullable<Home["mine"]>
  onOpen: () => void
}) {
  const { at } = useWorkspace().settings
  const [forgotten, setForgotten] = useState(false)
  const form = useForm({ resolver: zodResolver(enterPin), defaultValues: { pin: "" } })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async ({ pin }) => {
    try {
      const { secret } = await openWithPin(at, mine.salt, pin)
      await saveDeviceKeys(mine.id, await readyKeys(secret))
      onOpen()
    } catch (error) {
      showFormError(form, error)
    }
  })
  if (forgotten) return <NewPin forgotten onBack={() => setForgotten(false)} />
  return (
    <ChatStep title="Enter your chat PIN">
      <p className="text-muted-foreground">
        This device has not opened your messages yet, or you signed out.
      </p>
      <form noValidate onSubmit={submit}>
        <FieldGroup>
          <TextField
            label="Chat PIN"
            type="password"
            autoComplete="off"
            registration={form.register("pin")}
            error={errors.pin}
          />
          <FieldError errors={[errors.root]} />
          <div className="flex flex-wrap gap-2">
            <SubmitButton size="default" pending={isSubmitting}>
              Open my messages
            </SubmitButton>
            <Button type="button" variant="ghost" onClick={() => setForgotten(true)}>
              I forgot my PIN
            </Button>
          </div>
        </FieldGroup>
      </form>
    </ChatStep>
  )
}

const changePin = z.intersection(newPin, z.object({ old: oldPin }))

export function ChangePinDialog({
  salt,
  open,
  onClose,
}: {
  salt: string
  open: boolean
  onClose: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change chat PIN</DialogTitle>
          <DialogDescription>
            Your messages stay. Devices that are open now stay open.
          </DialogDescription>
        </DialogHeader>
        <ChangePinForm salt={salt} onClose={onClose} />
      </DialogContent>
    </Dialog>
  )
}

function ChangePinForm({ salt, onClose }: { salt: string; onClose: () => void }) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const form = useForm({
    resolver: zodResolver(changePin),
    defaultValues: { old: "", pin: "", repeat: "" },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async ({ old, pin }) => {
    try {
      const { proof, secret } = await openWithPin(at, salt, old)
      await callApi(ChangeChatPinDocument, {
        at,
        proof,
        values: await lockKeys(secret, pin),
      })
      toast.success("Chat PIN changed")
      onClose()
      await refresh()
    } catch (error) {
      if (error instanceof ApiError && error.field === "pin")
        form.setError("old", { message: error.message })
      else showFormError(form, error)
    }
  })
  return (
    <form noValidate onSubmit={submit}>
      <FieldGroup>
        <TextField
          label="Chat PIN now"
          type="password"
          autoComplete="off"
          registration={form.register("old")}
          error={errors.old}
        />
        <TextField
          label="New chat PIN"
          type="password"
          autoComplete="new-password"
          hint="At least 8 digits or letters."
          registration={form.register("pin")}
          error={errors.pin}
        />
        <TextField
          label="Repeat the new PIN"
          type="password"
          autoComplete="new-password"
          registration={form.register("repeat")}
          error={errors.repeat}
        />
        <FieldError errors={[errors.root]} />
        <SubmitButton size="default" className="self-start" pending={isSubmitting}>
          Change PIN
        </SubmitButton>
      </FieldGroup>
    </form>
  )
}
