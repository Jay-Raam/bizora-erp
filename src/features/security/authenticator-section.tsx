"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { QRCodeSVG } from "qrcode.react"
import { toast } from "sonner"
import { ConfirmButton } from "@/components/common/confirm-button"
import { SubmitButton } from "@/components/common/submit-button"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  FinishMfaSetupDocument,
  RenewRecoveryCodesDocument,
  StartMfaSetupDocument,
  TurnOffMfaDocument,
  type MySecurityQuery,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { openFresh } from "@/lib/open-fresh"
import { useChange, useRefresh } from "@/lib/use-change"

export function AuthenticatorSection({ me }: { me: MySecurityQuery["me"] }) {
  /** Shown once, right after they are made. */
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null)
  return (
    <section>
      <h2 className="mb-1 flex items-center gap-2 text-lg font-semibold tracking-tight">
        Authenticator app
        {me.mfaOn ? <Badge>On</Badge> : <Badge variant="outline">Off</Badge>}
      </h2>
      <p className="mb-4 text-sm text-muted-foreground">
        A code from your phone each time you sign in, so a stolen password or mailbox is
        not enough.
      </p>
      {recoveryCodes ? (
        <RecoveryCodes codes={recoveryCodes} />
      ) : me.mfaOn ? (
        <AppIsOn codesLeft={me.recoveryCodesLeft} onNewCodes={setRecoveryCodes} />
      ) : (
        <SetUpApp onDone={setRecoveryCodes} />
      )}
    </section>
  )
}

function SetUpApp({ onDone }: { onDone: (recoveryCodes: string[]) => void }) {
  const [code, setCode] = useState("")
  const refresh = useRefresh()
  const start = useMutation({
    mutationFn: () => callApi(StartMfaSetupDocument, {}),
    onError: (error) => toast.error(messageOf(error)),
  })
  const finish = useMutation({
    mutationFn: () => callApi(FinishMfaSetupDocument, { code: code.trim() }),
    onSuccess: async (data) => {
      onDone(data.finishMfaSetup)
      await refresh()
    },
  })
  const setup = start.data?.startMfaSetup

  if (!setup) {
    return (
      <SubmitButton
        type="button"
        size="default"
        pending={start.isPending}
        onClick={() => start.mutate()}
      >
        Set up the app
      </SubmitButton>
    )
  }
  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        finish.mutate()
      }}
    >
      <p className="text-sm">
        Scan this with an app such as Google Authenticator, Microsoft Authenticator or
        1Password.
      </p>
      {/* Cameras read dark on white best, in either theme. */}
      <div className="w-fit rounded-xl bg-white p-4">
        <QRCodeSVG
          value={setup.uri}
          size={176}
          title="QR code for the authenticator app"
        />
      </div>
      <p className="text-sm text-muted-foreground">
        Cannot scan it? Type this key into the app:
        <span className="mt-1 block font-medium break-all text-foreground select-all">
          {setup.secret.match(/.{4}/g)?.join(" ")}
        </span>
      </p>
      <Field data-invalid={finish.isError} className="max-w-56">
        <FieldLabel htmlFor="app-code">Code shown in the app</FieldLabel>
        <Input
          id="app-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          className="h-10 bg-background"
          value={code}
          aria-invalid={finish.isError}
          onChange={(event) => setCode(event.target.value)}
        />
        {finish.isError && <FieldError>{messageOf(finish.error)}</FieldError>}
      </Field>
      <SubmitButton size="default" className="self-start" pending={finish.isPending}>
        Turn on
      </SubmitButton>
    </form>
  )
}

function RecoveryCodes({ codes }: { codes: string[] }) {
  async function copy() {
    await navigator.clipboard.writeText(codes.join("\n"))
    toast.success("Copied")
  }
  return (
    <div className="flex flex-col items-start gap-4 rounded-xl bg-background p-5">
      <div>
        <h3 className="font-semibold">Save your recovery codes</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Each one signs you in once if you lose your phone. They are not shown again.
        </p>
      </div>
      <ul className="grid grid-cols-2 gap-x-8 gap-y-1.5 text-sm font-medium tracking-wide">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Button variant="outline" onClick={copy}>
          Copy codes
        </Button>
        <Button onClick={() => openFresh("/organisations")}>I have saved them</Button>
      </div>
    </div>
  )
}

function AppIsOn({
  codesLeft,
  onNewCodes,
}: {
  codesLeft: number
  onNewCodes: (recoveryCodes: string[]) => void
}) {
  const turnOff = useChange(TurnOffMfaDocument, "Authenticator app turned off")
  const renew = useMutation({
    mutationFn: () => callApi(RenewRecoveryCodesDocument, {}),
    onSuccess: (data) => onNewCodes(data.renewRecoveryCodes),
    onError: (error) => toast.error(messageOf(error)),
  })
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-sm">
        {codesLeft} recovery {codesLeft === 1 ? "code" : "codes"} left.
      </p>
      <div className="flex flex-wrap gap-2">
        <ConfirmButton
          variant="outline"
          size="default"
          className="bg-background"
          label="Make new recovery codes"
          title="Make new recovery codes?"
          description="The old codes stop working."
          confirmLabel="Make new codes"
          disabled={renew.isPending}
          onConfirm={() => renew.mutate()}
        />
        <ConfirmButton
          size="default"
          label="Turn off"
          title="Turn off the authenticator app?"
          description="Signing in will need only your password or an email code. Some organisations will not open without the app."
          confirmLabel="Turn off"
          disabled={turnOff.isPending}
          onConfirm={() => turnOff.mutate({})}
        />
      </div>
    </div>
  )
}
