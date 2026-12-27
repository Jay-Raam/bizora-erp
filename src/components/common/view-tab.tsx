import { TabsTrigger } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"

/**
 * A tab that filters the list below it. There is no panel for each tab, so it must not tell a
 * screen reader that there is one.
 */
export function ViewTab({
  className,
  ...props
}: React.ComponentProps<typeof TabsTrigger>) {
  return (
    <TabsTrigger
      className={cn("px-2.5", className)}
      {...props}
      aria-controls={undefined}
    />
  )
}
