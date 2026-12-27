"use client"

import Link from "next/link"
import { useQuery } from "@tanstack/react-query"
import { ArrowLeftIcon, ShieldAlertIcon } from "lucide-react"
import { DividedList } from "@/components/common/divided-list"
import { LoadError } from "@/components/common/load-error"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import {
  EndMyOtherSessionsDocument,
  EndMySessionDocument,
  MySecurityDocument,
  type MySecurityQuery,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useChange } from "@/lib/use-change"
import { formatMoment } from "@/shared/moments"
import { AuthenticatorSection } from "./authenticator-section"
import { PasskeySection } from "./passkey-section"
import { PasswordSection } from "./password-section"

const EVENTS: Record<string, string> = {
  registered: "Account created",
  "signed-in": "Signed in",
  "password-changed": "Password changed",
  "mfa-on": "Authenticator app turned on",
  "passkey-added": "Passkey added",
  "passkey-removed": "Passkey removed",
  "mfa-off": "Authenticator app turned off",
  "recovery-code-used": "Recovery code used",
  "recovery-codes-renewed": "New recovery codes made",
}

/** `needed` is set when an organisation or the admin pages sent the person here to add the app. */
export function SecurityScreen({ needed }: { needed: boolean }) {
  const security = useQuery({
    queryKey: ["my-security"],
    queryFn: () => callApi(MySecurityDocument, {}),
  })

  return (
    <div className="flex flex-col gap-10">
      <div>
        <Button
          variant="ghost"
          size="sm"
          asChild
          className="mb-4 -ml-2.5 text-muted-foreground"
        >
          <Link href="/organisations">
            <ArrowLeftIcon /> Organisations
          </Link>
        </Button>
        <h1 className="text-3xl font-semibold tracking-tight">Your security</h1>
      </div>
      {security.isPending && <Skeleton className="h-96" />}
      {security.isError && (
        <LoadError error={security.error} onRetry={() => security.refetch()} />
      )}
      {security.data && (
        <>
          {needed && !security.data.me.mfaOn && (
            <Alert className="bg-background">
              <ShieldAlertIcon />
              <AlertTitle>An authenticator app is needed for this</AlertTitle>
              <AlertDescription>
                Set it up below. It takes about a minute, and then you can continue.
              </AlertDescription>
            </Alert>
          )}
          <AuthenticatorSection me={security.data.me} />
          <PasskeySection />
          <PasswordSection />
          <Devices sessions={security.data.mySessions} />
          <Activity events={security.data.mySecurityEvents} />
        </>
      )}
    </div>
  )
}

function Devices({ sessions }: { sessions: MySecurityQuery["mySessions"] }) {
  const endOne = useChange(EndMySessionDocument, "Device signed out")
  const endOthers = useChange(
    EndMyOtherSessionsDocument,
    "Every other device was signed out"
  )
  return (
    <section>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lg font-semibold tracking-tight">Signed-in devices</h2>
        {sessions.length > 1 && (
          <Button
            variant="ghost"
            size="sm"
            disabled={endOthers.isPending}
            onClick={() => endOthers.mutate({})}
          >
            Sign out all others
          </Button>
        )}
      </div>
      <DividedList>
        {sessions.map((session) => (
          <Item key={session.id} className="px-1 py-3">
            <ItemContent>
              <ItemTitle>
                {session.device}
                {session.current && <Badge variant="secondary">This device</Badge>}
              </ItemTitle>
              <ItemDescription>
                Last used {formatMoment(session.lastSeenAt)}
                {session.ip && `, ${session.ip}`}
              </ItemDescription>
            </ItemContent>
            {!session.current && (
              <ItemActions>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={endOne.isPending}
                  onClick={() => endOne.mutate({ id: session.id })}
                >
                  Sign out
                </Button>
              </ItemActions>
            )}
          </Item>
        ))}
      </DividedList>
    </section>
  )
}

function Activity({ events }: { events: MySecurityQuery["mySecurityEvents"] }) {
  return (
    <section>
      <h2 className="mb-3 text-lg font-semibold tracking-tight">Recent activity</h2>
      <DividedList>
        {events.map((event) => (
          <Item key={event.id} className="px-1 py-3">
            <ItemContent>
              <ItemTitle>{EVENTS[event.kind] ?? event.kind}</ItemTitle>
              <ItemDescription>
                {formatMoment(event.at)}, {event.device}
                {event.ip && `, ${event.ip}`}
              </ItemDescription>
            </ItemContent>
          </Item>
        ))}
      </DividedList>
    </section>
  )
}
