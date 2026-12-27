import { LockIcon } from "lucide-react"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"

export function NoAccess({ what }: { what: string }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <LockIcon />
        </EmptyMedia>
        <EmptyTitle>
          <h1>Your role does not show {what}</h1>
        </EmptyTitle>
        <EmptyDescription>
          Ask an admin if you need it, or switch to another branch.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}
