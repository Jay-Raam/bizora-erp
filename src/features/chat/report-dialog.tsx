import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ReportChatMessageDocument } from "@/graphql/generated/graphql"
import { useChange } from "@/lib/use-change"
import { REPORT_REASONS, REPORT_REASON_TEXT } from "@/shared/chat/reports"

/** Shows one message to the owner. Choosing the reason sends it. */
export function ReportDialog({
  messageId,
  onClose,
}: {
  /** Null while nothing is reported. */
  messageId: string | null
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const report = useChange(ReportChatMessageDocument, "Reported. Thank you.")
  return (
    <Dialog open={messageId !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Report this message</DialogTitle>
          <DialogDescription>
            The owner of your company gets this message and your name. Nobody else learns
            of it. What is wrong with it?
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          {REPORT_REASONS.map((reason) => (
            <Button
              key={reason}
              variant="outline"
              disabled={report.isPending}
              onClick={() =>
                messageId &&
                report.mutate({ at, id: messageId, reason }, { onSettled: onClose })
              }
            >
              {REPORT_REASON_TEXT[reason]}
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
