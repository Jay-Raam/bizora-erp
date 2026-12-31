import { useEffect, useState } from "react"

/** The value once it has stopped changing, so that typing does not ask the server each time. */
export function useSettled<Value>(value: Value, wait = 400): Value {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), wait)
    return () => clearTimeout(timer)
  }, [value, wait])
  return settled
}
