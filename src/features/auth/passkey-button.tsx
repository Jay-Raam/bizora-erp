"use client"

import { useSyncExternalStore } from "react"
import { useMutation } from "@tanstack/react-query"
import { browserSupportsWebAuthn, startAuthentication } from "@simplewebauthn/browser"
import { KeyRoundIcon } from "lucide-react"
import { toast } from "sonner"
import { SubmitButton } from "@/components/common/submit-button"
import {
  FinishPasskeySignInDocument,
  StartPasskeySignInDocument,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"

const never = () => () => {}

/** Signs in with the fingerprint, face or PIN of this device. Shown where that exists. */
export function PasskeyButton({ onDone }: { onDone: () => void }) {
  // The server cannot know what the browser can do, so it draws nothing.
  const supported = useSyncExternalStore(never, browserSupportsWebAuthn, () => false)
  const signIn = useMutation({
    mutationFn: async () => {
      const { startPasskeySignIn } = await callApi(StartPasskeySignInDocument, {})
      const answer = await startAuthentication({
        optionsJSON: JSON.parse(startPasskeySignIn),
      })
      await callApi(FinishPasskeySignInDocument, { answer: JSON.stringify(answer) })
    },
    onSuccess: onDone,
    onError: (error) => {
      // Closing the device's own window is not a mistake to report.
      if (error.name !== "NotAllowedError") toast.error(messageOf(error))
    },
  })
  if (!supported) return null
  return (
    <SubmitButton
      type="button"
      variant="outline"
      className="border-transparent bg-(--auth-field) dark:bg-(--auth-field)"
      pending={signIn.isPending}
      disabled={signIn.isPending}
      onClick={() => signIn.mutate()}
    >
      <KeyRoundIcon /> Sign in with a passkey
    </SubmitButton>
  )
}
