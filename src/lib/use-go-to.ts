import { useTransition } from "react"
import { useRouter } from "next/navigation"

/**
 * Opens another page after something was saved. `isLeaving` stays true until that page is there,
 * so the button that saved cannot be pressed a second time and save everything twice.
 */
export function useGoTo() {
  const router = useRouter()
  const [isLeaving, startLeaving] = useTransition()
  const goTo = (href: string) => startLeaving(() => router.push(href))
  return { goTo, isLeaving }
}
