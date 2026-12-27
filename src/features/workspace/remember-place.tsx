"use client"

import { useEffect } from "react"
import { usePathname } from "next/navigation"
import { LAST_PLACE_COOKIE } from "@/shared/return-path"

const A_MONTH = 30 * 24 * 60 * 60

/** Notes the page being worked on, so that opening the app again leads back to it. */
export function RememberPlace() {
  const path = usePathname()
  useEffect(() => {
    document.cookie = `${LAST_PLACE_COOKIE}=${path}; path=/; max-age=${A_MONTH}; samesite=lax`
  }, [path])
  return null
}
