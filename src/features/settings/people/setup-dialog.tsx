import { SubmitButton } from "@/components/common/submit-button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/** The frame of the small forms on the page for working time and leave. */
export function SetupDialog({
  title,
  description,
  submitLabel,
  pending,
  onSubmit,
  onClose,
  children,
}: {
  title: string
  description: string
  submitLabel: string
  pending: boolean
  onSubmit: React.FormEventHandler
  onClose: () => void
  children: React.ReactNode
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
          {children}
          <DialogFooter>
            <SubmitButton size="default" pending={pending}>
              {submitLabel}
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
