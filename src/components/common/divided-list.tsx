import { Children, isValidElement } from "react"
import { ItemGroup } from "@/components/ui/item"
import { cn } from "@/lib/utils"

/** shadcn items as one list with lines between them, for dense lists of records. */
export function DividedList({
  className,
  children,
  ...props
}: React.ComponentProps<typeof ItemGroup>) {
  return (
    <ItemGroup className={cn("gap-0! border-y", className)} {...props}>
      {/* Items are often links, so what makes them a part of the list goes around them. */}
      {Children.toArray(children).map((child, index) => (
        <div
          key={(isValidElement(child) && child.key) || index}
          role="listitem"
          className="not-first:border-t *:data-[slot=item]:rounded-none *:data-[slot=item]:border-0"
        >
          {child}
        </div>
      ))}
    </ItemGroup>
  )
}
