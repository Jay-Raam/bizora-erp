import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { messageOf } from "@/lib/api"

export function LoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyTitle>This could not be loaded</EmptyTitle>
        <EmptyDescription>{messageOf(error)}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" onClick={onRetry}>
          Try again
        </Button>
      </EmptyContent>
    </Empty>
  )
}
