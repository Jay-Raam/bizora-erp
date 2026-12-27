import { useSyncExternalStore } from "react"

const never = () => () => {}

/**
 * False on the server and while React takes over the server's page, and true from then on. Parts
 * of a page are taken over one after the other, so an earlier part may already have loaded
 * something that the server did not show. Reading it too early would give different texts.
 */
export const useHydrated = () =>
  useSyncExternalStore(
    never,
    () => true,
    () => false
  )
