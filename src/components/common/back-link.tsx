import Link from "next/link"
import { ArrowLeftIcon } from "lucide-react"
import { Button } from "@/components/ui/button"

export function BackLink({
  href,
  children,
}: {
  href: string
  children: React.ReactNode
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      asChild
      className="mb-3 -ml-2.5 text-muted-foreground"
    >
      <Link href={href}>
        <ArrowLeftIcon /> {children}
      </Link>
    </Button>
  )
}
