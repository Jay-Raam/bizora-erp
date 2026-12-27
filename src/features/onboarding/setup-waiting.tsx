import Link from "next/link"
import { HourglassIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"

/** For people of a new company who cannot do its setup themselves. */
export function SetupWaiting() {
  return (
    <Empty className="min-h-[60svh]">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HourglassIcon />
        </EmptyMedia>
        <EmptyTitle>
          <h1>This organisation is still being set up</h1>
        </EmptyTitle>
        <EmptyDescription>
          You can work here once its owner has finished the first steps.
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
