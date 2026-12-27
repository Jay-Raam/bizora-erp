import type { Metadata } from "next"
import Link from "next/link"
import { HammerIcon } from "lucide-react"
import { NAVIGATION, pagesOf } from "@/components/shell/navigation"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"

type Props = PageProps<"/o/[org]/b/[branch]/[...page]">

async function findTitle(params: Props["params"]) {
  const path = `/${(await params).page.join("/")}`
  return (
    pagesOf(NAVIGATION).find((page) => path.startsWith(page.path) && page.path !== "")
      ?.title ?? "This page"
  )
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: await findTitle(params) }
}

/** Stands in for screens that are not built yet. */
export default async function NotBuiltPage({ params }: Props) {
  const { org, branch } = await params
  const title = await findTitle(params)
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HammerIcon />
        </EmptyMedia>
        <EmptyTitle>
          <h1>{title} is not built yet</h1>
        </EmptyTitle>
        <EmptyDescription>It comes in a later stage of the plan.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" asChild>
          <Link href={`/o/${org}/b/${branch}`}>Go to Home</Link>
        </Button>
      </EmptyContent>
    </Empty>
  )
}
