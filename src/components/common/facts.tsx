import { cn } from "@/lib/utils"

/** Short labelled facts about a record. Facts with nothing to show are left out. */
export function Facts({
  facts,
  className,
}: {
  facts: { label: string; value: React.ReactNode }[]
  className?: string
}) {
  return (
    <dl
      className={cn("grid grid-cols-2 gap-x-6 gap-y-4 text-sm sm:grid-cols-3", className)}
    >
      {facts
        .filter((fact) => fact.value !== "" && fact.value !== null)
        .map((fact) => (
          <div key={fact.label} className="min-w-0">
            <dt className="text-muted-foreground">{fact.label}</dt>
            <dd className="mt-0.5 font-medium break-words">{fact.value}</dd>
          </div>
        ))}
    </dl>
  )
}
