import Link from "next/link"
import { ChevronRightIcon } from "lucide-react"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"

export type Choice = {
  href: string
  title: string
  description: string
  media: React.ReactNode
  badge?: React.ReactNode
}

/** The list used to pick an organisation, then a branch. */
export function WorkspaceChooser({ choices }: { choices: Choice[] }) {
  return (
    <ItemGroup className="gap-2">
      {choices.map((choice) => (
        <div key={choice.href} role="listitem">
          <Item variant="outline" asChild className="bg-background py-3.5">
            <Link href={choice.href}>
              <ItemMedia className="size-10 rounded-lg bg-accent text-base font-semibold text-accent-foreground [&_svg]:size-5">
                {choice.media}
              </ItemMedia>
              <ItemContent>
                <ItemTitle className="text-base">{choice.title}</ItemTitle>
                <ItemDescription>{choice.description}</ItemDescription>
              </ItemContent>
              <ItemActions>
                {choice.badge}
                <ChevronRightIcon className="size-4 text-muted-foreground" aria-hidden />
              </ItemActions>
            </Link>
          </Item>
        </div>
      ))}
    </ItemGroup>
  )
}
