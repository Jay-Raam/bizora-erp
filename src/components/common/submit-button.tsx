import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

/** Shows that work is going on, and stops a second click. */
export function SubmitButton({
  pending,
  children,
  ...props
}: React.ComponentProps<typeof Button> & { pending: boolean }) {
  return (
    <Button type="submit" size="lg" disabled={pending} {...props}>
      {pending && <Spinner />}
      {children}
    </Button>
  )
}
