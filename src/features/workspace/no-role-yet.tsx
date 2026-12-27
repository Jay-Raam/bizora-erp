import Link from "next/link"
import { UserLockIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"

export function NoRoleYet() {
  return (
    <Empty className="min-h-[60svh]">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <UserLockIcon />
        </EmptyMedia>
        <EmptyTitle>
          <h1>You cannot work here right now</h1>
        </EmptyTitle>
        <EmptyDescription>
          You may need a role in a branch, which an admin can give you. Or the owner has
          switched this organisation off for now.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" asChild>
          <Link href="/organisations">Choose another organisation</Link>
        </Button>
      </EmptyContent>
    </Empty>
  )
}
