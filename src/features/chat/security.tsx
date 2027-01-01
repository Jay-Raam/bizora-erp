import { useEffect, useState } from "react"
import Link from "next/link"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import {
  HistoryIcon,
  LockIcon,
  SmartphoneIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react"
import { toast } from "sonner"
import { ConfirmButton } from "@/components/common/confirm-button"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Switch } from "@/components/ui/switch"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  ChatKeysDocument,
  LockWholeChatDocument,
  RemoveChatPinDocument,
} from "@/graphql/generated/graphql"
import { messageOf } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useChange, useRefresh } from "@/lib/use-change"
import { formatMoment } from "@/shared/moments"
import { openLock, showSecurity, useChatLock } from "@/stores/chat-lock"
import type { Home, Me } from "./chat-device"
import { bringBack, missingOn, shareWith, type MyDevice } from "./my-keys"
import { NotificationsBanner } from "./notifications"
import { NewPinForm, PinForm } from "./pin-form"

/** The devices of this person. Also notices when another one shared older keys with this one. */
function useMyDevices(me: Me) {
  const { at } = useWorkspace().settings
  const queries = useQueryClient()
  const keys = useApi(
    ChatKeysDocument,
    { at, known: [me.deviceId] },
    { refetchInterval: 30_000 }
  ).data?.chatKeys
  const here = keys?.devices.find(({ id }) => id === me.deviceId)
  const count = here?.keysIds.length
  useEffect(() => {
    if (count !== undefined && count > me.sets.size)
      void queries.invalidateQueries({ queryKey: ["my chat keys"] })
  }, [count, me.sets.size, queries])
  if (!keys || keys.isDemo) return { others: [], older: 0, missing: () => 0 }
  const others = keys.devices.filter(({ id, isPin }) => !isPin && id !== me.deviceId)
  const elsewhere = new Set(others.flatMap(({ keysIds }) => keysIds))
  return {
    others,
    /** How much of before another device could show here. */
    older: [...elsewhere].filter((id) => !here?.keysIds.includes(id)).length,
    missing: (device: MyDevice) => missingOn(device, keys).length,
  }
}

function useShare() {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  return useMutation({
    mutationFn: (device: MyDevice) => shareWith(at, device),
    onSuccess: async () => {
      toast.success("Your old messages are on both devices now")
      await refresh()
    },
    onError: (error) => toast.error(messageOf(error)),
  })
}

const CLOSED = "bizora-chat-closed"
const readClosed = () =>
  (localStorage.getItem(CLOSED) ?? "").split(" ").filter(Boolean).slice(-20)

/** One thing at a time above the chats, and each of them only until it was closed. */
export function ChatBanner({ home, me }: { home: Home; me: Me }) {
  const { at } = useWorkspace().settings
  const { others, older, missing } = useMyDevices(me)
  const share = useShare()
  const [closed, setClosed] = useState(readClosed)
  const [entersPin, setEntersPin] = useState(false)
  const refresh = useRefresh()
  const salt = home.pin?.salt
  const close = (name: string) => {
    const next = [...closed, name]
    localStorage.setItem(CLOSED, next.join(" "))
    setClosed(next)
  }
  if (home.isDemo) return null
  const other = others.find(
    (device) => missing(device) > 0 && !closed.includes(device.id)
  )
  if (other)
    return (
      <Banner
        icon={SmartphoneIcon}
        text={`You opened the chat on ${other.name}. Show your old messages there too?`}
        onClose={() => close(other.id)}
      >
        <Button size="sm" disabled={share.isPending} onClick={() => share.mutate(other)}>
          Show them
        </Button>
        <Button size="sm" variant="outline" asChild>
          <Link href="/security">Not me</Link>
        </Button>
      </Banner>
    )
  const olderName = `older-${me.deviceId}`
  if (older > 0 && !closed.includes(olderName))
    return (
      <Banner
        icon={HistoryIcon}
        text="Your old messages are on your other device. Open the chat there and press Show them."
        onClose={() => close(olderName)}
      >
        {salt && (
          <Button size="sm" variant="outline" onClick={() => setEntersPin(true)}>
            Use my PIN
          </Button>
        )}
        <Dialog open={entersPin} onOpenChange={setEntersPin}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Show my old messages here</DialogTitle>
              <DialogDescription>Your PIN opens them on this device.</DialogDescription>
            </DialogHeader>
            <PinForm
              action="Show my messages"
              onPin={async (pin) => {
                if (salt) await bringBack(at, salt, pin)
                setEntersPin(false)
                await refresh()
              }}
            />
          </DialogContent>
        </Dialog>
      </Banner>
    )
  const reminds = !home.pin && home.chats.length > 0 && !closed.includes("pin")
  return (
    <NotificationsBanner
      otherwise={
        reminds && (
          <Banner
            icon={LockIcon}
            text="With a PIN you can lock your chat, and keep old messages if you lose this device."
            onClose={() => close("pin")}
          >
            <Button size="sm" variant="outline" onClick={() => showSecurity(true)}>
              Set a PIN
            </Button>
          </Banner>
        )
      }
    />
  )
}

function Banner({
  icon: Icon,
  text,
  onClose,
  children,
}: {
  icon: LucideIcon
  text: string
  onClose: () => void
  children: React.ReactNode
}) {
  return (
    <div className="mx-3 mt-3 flex items-start gap-2 rounded-lg bg-muted p-3 text-sm">
      <Icon className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <p>{text}</p>
        <div className="mt-2 flex flex-wrap gap-2 empty:hidden">{children}</div>
      </div>
      <Button variant="ghost" size="icon-xs" aria-label="Not now" onClick={onClose}>
        <XIcon />
      </Button>
    </div>
  )
}

export function SecurityDialog({ home, me }: { home: Home; me: Me }) {
  const open = useChatLock((lock) => lock.showsSecurity)
  return (
    <Dialog open={open} onOpenChange={showSecurity}>
      <DialogContent className="max-h-[90svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Security</DialogTitle>
          <DialogDescription>
            Messages are encrypted. This is a work chat. Your company can open chats when
            it has a reason.
          </DialogDescription>
        </DialogHeader>
        {home.isDemo ? (
          <p className="text-sm">This is a shared demo login, so it cannot have a PIN.</p>
        ) : (
          <>
            <PinPart home={home} />
            <Devices me={me} />
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function PinPart({ home }: { home: Home }) {
  const { at } = useWorkspace().settings
  const [writing, setWriting] = useState(false)
  const lock = useChange(LockWholeChatDocument, "Saved")
  const remove = useChange(RemoveChatPinDocument, "PIN removed")
  if (writing || !home.pin)
    return (
      <section className="flex flex-col gap-4 text-sm">
        {!home.pin && (
          <p>
            A PIN is your choice. It can lock the whole chat or single chats, and it
            brings your old messages back if you lose this device.
          </p>
        )}
        <NewPinForm onDone={() => setWriting(false)} />
      </section>
    )
  return (
    <section className="flex flex-col gap-4 text-sm">
      <Field orientation="horizontal">
        <Switch
          id="lock-all"
          checked={home.pin.locksAll}
          disabled={lock.isPending}
          onCheckedChange={(on) => {
            // Not in front of somebody who is in it now.
            openLock()
            lock.mutate({ at, on })
          }}
        />
        <div>
          <FieldLabel htmlFor="lock-all">Lock the full chat</FieldLabel>
          <FieldDescription>
            Asks for your PIN after you were away for five minutes. To lock one chat only,
            open it and use its three dots.
          </FieldDescription>
        </div>
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => setWriting(true)}>
          Change PIN
        </Button>
        <ConfirmButton
          variant="outline"
          label="Remove PIN"
          title="Remove your chat PIN?"
          description="All locks go with it. Your messages stay on the devices that show them now."
          confirmLabel="Remove PIN"
          disabled={remove.isPending}
          onConfirm={() => remove.mutate({ at })}
        />
      </div>
    </section>
  )
}

function Devices({ me }: { me: Me }) {
  const { others, missing } = useMyDevices(me)
  const share = useShare()
  if (others.length === 0) return null
  return (
    <section className="border-t pt-4 text-sm">
      <h3 className="font-medium">Your other devices</h3>
      <ul className="mt-2 divide-y">
        {others.map((device) => (
          <li key={device.id} className="flex items-center justify-between gap-3 py-2">
            <span>
              <span className="block">{device.name}</span>
              <span className="block text-muted-foreground">
                Since {formatMoment(device.createdAt)}
              </span>
            </span>
            {missing(device) > 0 && (
              <Button
                variant="outline"
                size="sm"
                disabled={share.isPending}
                onClick={() => share.mutate(device)}
              >
                Show old messages there
              </Button>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-muted-foreground">
        If you do not know one of them, sign it out under{" "}
        <Link href="/security" className="underline underline-offset-4">
          Your security
        </Link>{" "}
        and change your password.
      </p>
    </section>
  )
}
