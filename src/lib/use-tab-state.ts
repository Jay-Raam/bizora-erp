"use client"

import { useCallback, useSyncExternalStore } from "react"
import { usePathname } from "next/navigation"

/**
 * Like useState, and still there after a refresh or a visit elsewhere, until the tab is closed or
 * the person signs out. Kept in the tab and not in the address, so that names typed into a search
 * box do not end up in the browser's history or in a server's log.
 */
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function useTabState<Value>(name: string, initial: Value) {
  const key = `keel:${usePathname()}:${name}`
  const stored = useSyncExternalStore(
    subscribe,
    () => sessionStorage.getItem(key),
    () => null
  )
  const value = stored === null ? initial : (JSON.parse(stored) as Value)
  const set = useCallback(
    (next: Value | ((old: Value) => Value)) => {
      const now = sessionStorage.getItem(key)
      const old = now === null ? initial : (JSON.parse(now) as Value)
      const after =
        typeof next === "function" ? (next as (old: Value) => Value)(old) : next
      sessionStorage.setItem(key, JSON.stringify(after))
      listeners.forEach((listener) => listener())
    },
    [key, initial]
  )
  return [value, set] as const
}
