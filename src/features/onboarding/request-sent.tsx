import Link from "next/link"
import { ClockIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { REVIEW_NOTE } from "@/shared/onboarding/company.schema"

export function RequestSent({ email }: { email: string }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ClockIcon />
        </EmptyMedia>
        <EmptyTitle>
          <h1>Your request is waiting for approval</h1>
        </EmptyTitle>
        <EmptyDescription>
          {REVIEW_NOTE} We email {email} when it is decided. Until then you cannot sign
          in.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" asChild>
          <Link href="/login">Back to sign in</Link>
        </Button>
      </EmptyContent>
    </Empty>
  )
}
