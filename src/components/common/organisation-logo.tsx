import { cn } from "cn"
import { imageAddress } from "@/lib/images"

/** The logo of a company, or its first letter as long as there is none. */
export function OrganisationLogo({
  organisation,
  className,
}: {
  organisation: { slug: string; name: string; logo: string | null }
  className?: string
}) {
  const shape =
    "flex aspect-square size-8 shrink-0 items-center justify-center rounded-lg"
  if (!organisation.logo)
    return (
      <span
        aria-hidden
        className={cn(
          shape,
          "bg-sidebar-primary text-sm font-semibold text-sidebar-primary-foreground",
          className
        )}
      >
        {organisation.name[0]}
      </span>
    )
  return (
    // White, because most logos are made for paper.
    <span className={cn(shape, "border bg-white p-0.5", className)}>
      {/* Comes from our own address with a check of the right, which next/image cannot pass on. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={imageAddress(organisation.slug, "logo", organisation.logo)}
        alt=""
        className="max-h-full max-w-full object-contain"
      />
    </span>
  )
}
