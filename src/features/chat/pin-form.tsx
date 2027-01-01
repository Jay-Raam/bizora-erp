import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import { LockIcon } from "lucide-react"
import { toast } from "sonner"
import { z } from "zod"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import { Button } from "@/components/ui/button"
import { FieldError, FieldGroup } from "@/components/ui/field"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { CheckChatPinDocument, RemoveChatPinDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useChange, useRefresh } from "@/lib/use-change"
import { chatPinSchema } from "@/shared/chat/chat.schema"
import { proveKnowing } from "@/shared/chat/crypto"
import { savePin } from "./my-keys"

const enterPin = z.object({ pin: z.string().min(1, "Enter your chat PIN.") })

/** `onPin` does what the PIN is needed for. It fails when the PIN is wrong. */
export function PinForm({
  action,
  onPin,
}: {
  action: string
  onPin: (pin: string) => Promise<unknown>
}) {
  const form = useForm({ resolver: zodResolver(enterPin), defaultValues: { pin: "" } })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async ({ pin }) => {
    try {
      await onPin(pin)
    } catch (error) {
      showFormError(form, error)
    }
  })
  return (
    <form noValidate onSubmit={submit} className="w-full">
      <FieldGroup>
        <TextField
          label="Chat PIN"
          type="password"
          autoComplete="off"
          registration={form.register("pin")}
          error={errors.pin}
        />
        <FieldError errors={[errors.root]} />
        <SubmitButton size="default" className="self-start" pending={isSubmitting}>
          {action}
        </SubmitButton>
      </FieldGroup>
    </form>
  )
}

/** In place of a chat, or of all of them, that its owner locked. */
export function Locked({
  title,
  salt,
  onOpen,
}: {
  title: string
  salt: string
  onOpen: () => void
}) {
  const { at } = useWorkspace().settings
  const [forgotten, setForgotten] = useState(false)
  const remove = useChange(RemoveChatPinDocument, "PIN removed")
  return (
    <section className="mx-auto flex h-full w-full max-w-xs flex-col items-start justify-center gap-4 p-4 text-sm">
      <LockIcon className="size-6 text-muted-foreground" />
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      {forgotten ? (
        <>
          <p className="text-muted-foreground">
            Confirm with your password or app that it is you. Then the PIN and all locks
            are removed. Your messages stay on this device.
          </p>
          <div className="flex gap-2">
            <Button disabled={remove.isPending} onClick={() => remove.mutate({ at })}>
              Remove the PIN
            </Button>
            <Button variant="ghost" onClick={() => setForgotten(false)}>
              Back
            </Button>
          </div>
        </>
      ) : (
        <>
          <PinForm
            action="Open"
            onPin={async (pin) => {
              await callApi(CheckChatPinDocument, {
                at,
                proof: await proveKnowing(pin, salt),
              })
              onOpen()
            }}
          />
          <Button variant="link" className="px-0" onClick={() => setForgotten(true)}>
            I forgot my PIN
          </Button>
        </>
      )}
    </section>
  )
}

const newPin = z
  .object({ pin: chatPinSchema, repeat: z.string() })
  .refine(({ pin, repeat }) => pin === repeat, {
    path: ["repeat"],
    message: "The two are not the same.",
  })

export function NewPinForm({ onDone }: { onDone: () => void }) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const form = useForm({
    resolver: zodResolver(newPin),
    defaultValues: { pin: "", repeat: "" },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async ({ pin }) => {
    try {
      await savePin(at, pin)
      toast.success("PIN saved")
      onDone()
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })
  return (
    <form noValidate onSubmit={submit}>
      <FieldGroup>
        <TextField
          label="New chat PIN"
          type="password"
          autoComplete="new-password"
          hint="At least 8 digits or letters. Not the same as your password."
          registration={form.register("pin")}
          error={errors.pin}
        />
        <TextField
          label="Repeat the PIN"
          type="password"
          autoComplete="new-password"
          registration={form.register("repeat")}
          error={errors.repeat}
        />
        <FieldError errors={[errors.root]} />
        <SubmitButton size="default" className="self-start" pending={isSubmitting}>
          Save PIN
        </SubmitButton>
      </FieldGroup>
    </form>
  )
}
