import { SubmitButton } from "@/components/common/submit-button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/** The frame of the forms about pay. */
export function PayDialog({
  title,
  description,
  submitLabel,
  pending,
  wide = false,
  onSubmit,
  onClose,
  children,
}: {
  title: string
  description: string
  submitLabel: string
  pending: boolean
  wide?: boolean
  onSubmit: React.FormEventHandler
  onClose: () => void
  children: React.ReactNode
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className={`max-h-[92svh] overflow-y-auto ${wide ? "sm:max-w-lg" : "sm:max-w-md"}`}
      >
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
