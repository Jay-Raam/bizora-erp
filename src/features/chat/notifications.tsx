"use client"

import { useEffect, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { BellRingIcon, XIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { messageOf } from "@/lib/api"
import {
  keepPushGoing,
  readPushState,
  turnPushOff,
  turnPushOn,
  type PushState,
} from "@/lib/push"

const STATE = ["push state"]
const NOT_NOW = "bizora-no-push-banner"

const usePushState = () =>
  useQuery({ queryKey: STATE, queryFn: readPushState, networkMode: "always" })

function useSwitch() {
  const queries = useQueryClient()
  return useMutation({
    mutationFn: (on: boolean) => (on ? turnPushOn() : turnPushOff()),
    onSuccess: (_, on) =>
      toast.success(on ? "Notifications are on" : "Notifications are off"),
    onError: (error) => toast.error(messageOf(error)),
    onSettled: () => queries.invalidateQueries({ queryKey: STATE }),
  })
}

const EXPLAINED: Record<PushState, string> = {
  on: "This device tells you about new messages, also while Bizora is closed.",
  off: "This device can tell you about new messages while Bizora is closed.",
  blocked:
    "Your browser was told not to show notifications of Bizora. Change it in the settings of the browser for this site, then open Bizora again.",
  install:
    "On an iPhone or iPad, press Share, then Add to Home Screen. Open Bizora from there and come back to this window.",
  never: "This browser cannot show notifications. Try Chrome, Edge, Firefox or Safari.",
}

export function NotificationsDialog({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const state = usePushState()
  const change = useSwitch()
  const now = state.data
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Notifications</DialogTitle>
          <DialogDescription>
            They say who wrote, never what. Muted chats stay quiet.
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm">
          {now ? EXPLAINED[now] : state.isError ? messageOf(state.error) : "Loading"}
        </p>
        {(now === "on" || now === "off") && (
          <Button
            className="self-start"
            variant={now === "on" ? "outline" : "default"}
            disabled={change.isPending}
            onClick={() => change.mutate(now === "off")}
          >
            {change.isPending && <Spinner />}
            {now === "on" ? "Turn off on this device" : "Turn on on this device"}
          </Button>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** Asks once, above the chats. A browser may ask its own question only after a click. */
export function NotificationsBanner({
  otherwise,
}: {
  /** What may be shown when there is nothing to ask here. */
  otherwise: React.ReactNode
}) {
  const state = usePushState().data
  const change = useSwitch()
  const [hidden, setHidden] = useState(() => localStorage.getItem(NOT_NOW) !== null)
  if (hidden || state !== "off") return otherwise
  return (
    <div className="mx-3 mt-3 flex items-start gap-2 rounded-lg bg-muted p-3 text-sm">
      <BellRingIcon className="mt-0.5 size-4 shrink-0" />
      <div className="flex-1">
        <p>Hear about new messages when Bizora is closed.</p>
        <Button
          size="sm"
          className="mt-2"
          disabled={change.isPending}
          onClick={() => change.mutate(true)}
        >
          Turn on notifications
        </Button>
      </div>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Not now"
        onClick={() => {
          localStorage.setItem(NOT_NOW, "1")
          setHidden(true)
        }}
      >
        <XIcon />
      </Button>
    </div>
  )
}

/** Once for each visit, on every page. Draws nothing. */
export function KeepNotificationsGoing() {
  useEffect(() => {
    keepPushGoing().catch(() => {})
  }, [])
  return null
}
