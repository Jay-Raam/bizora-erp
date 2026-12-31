"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { CopyIcon } from "lucide-react"
import { toast } from "sonner"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SaveChatAdminKeyDocument } from "@/graphql/generated/graphql"
import { ApiError, callApi, messageOf } from "@/lib/api"
import { useRefresh } from "@/lib/use-change"
import { lockKeys, makeKeys, makePhrase, readPhrase } from "@/shared/chat/crypto"

/** Makes the key of the super admin on this device and shows its phrase once. */
export function NewAdminKey({ onDone }: { onDone?: () => void }) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const [phrase, setPhrase] = useState("")
  const [typed, setTyped] = useState("")
  const save = useMutation({
    mutationFn: async () => {
      if (readPhrase(typed) !== phrase)
        throw new ApiError("That is not the phrase above. Check each letter.", "INVALID")
      const { publicKeys, secret } = await makeKeys()
      const { salt, backup } = await lockKeys(secret, phrase)
      await callApi(SaveChatAdminKeyDocument, {
        at,
        values: { exchangeKey: publicKeys.exchangeKey, salt, backup },
      })
    },
    onSuccess: async () => {
      toast.success("Super admin key saved")
      onDone?.()
      await refresh()
    },
  })
  if (!phrase)
    return (
      <Button className="self-start" onClick={() => setPhrase(makePhrase())}>
        Show my secret phrase
      </Button>
    )
  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        save.mutate()
      }}
    >
      <div>
        <p className="font-medium">Write this down and keep it somewhere safe</p>
        <p
          data-testid="phrase"
          className="mt-2 rounded-lg border bg-muted px-4 py-3 text-center text-base font-medium tracking-wide break-words tabular-nums"
        >
          {phrase}
        </p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="mt-1"
          onClick={() =>
            navigator.clipboard.writeText(phrase).then(
              () => toast.success("Copied"),
              () => toast.error("Could not copy. Write it down.")
            )
          }
        >
          <CopyIcon /> Copy
        </Button>
        <p className="mt-2 text-muted-foreground">
          It is shown only now. If it is lost, chats from before cannot be opened by the
          super admin again.
        </p>
      </div>
      <Field data-invalid={save.isError}>
        <FieldLabel htmlFor="phrase">Type the phrase to show that you have it</FieldLabel>
        <Input
          id="phrase"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          value={typed}
          aria-invalid={save.isError}
          onChange={(event) => {
            setTyped(event.target.value)
            save.reset()
          }}
        />
        {save.isError && <FieldError>{messageOf(save.error)}</FieldError>}
      </Field>
      <SubmitButton size="default" className="self-start" pending={save.isPending}>
        Save the key
      </SubmitButton>
    </form>
  )
}
