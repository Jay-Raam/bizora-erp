import { useSyncExternalStore } from "react"

const MINUTE = 60_000
let now = Date.now()

function subscribe(onChange: () => void) {
  now = Date.now()
  const timer = setInterval(() => {
    now = Date.now()
    onChange()
  }, MINUTE)
  return () => clearInterval(timer)
}
const read = () => now

/** The current time, updated every minute, for texts such as "3 h left". */
export const useNow = () => useSyncExternalStore(subscribe, read, read)
