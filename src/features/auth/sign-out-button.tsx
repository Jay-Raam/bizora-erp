"use client"

import { LogOutIcon } from "lucide-react"
import { forgetDevice } from "@/features/chat/device-store"
import { Button } from "@/components/ui/button"
import { SignOutDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { turnPushOff } from "@/lib/push"
import { openFresh } from "@/lib/open-fresh"
import { LAST_PLACE_COOKIE } from "@/shared/return-path"

/** Leaves with a full page load, so no data stays in memory for the next person. */
export async function signOut() {
  // Before the session ends, because the server has to know who asks.
  await turnPushOff().catch(() => {})
  await callApi(SignOutDocument, {}).catch(() => {})
  // Nothing of this person stays for the next one in this tab.
  sessionStorage.clear()
  await forgetDevice().catch(() => {})
  document.cookie = `${LAST_PLACE_COOKIE}=; path=/; max-age=0`
  openFresh("/login")
}

export function SignOutButton() {
  return (
    <Button variant="ghost" onClick={signOut}>
      <LogOutIcon /> Sign out
    </Button>
  )
}
