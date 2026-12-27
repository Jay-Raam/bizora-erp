import { ScaleIcon } from "lucide-react"
import { APP_NAME } from "@/shared/app"

export function Logo() {
  return (
    <span className="flex items-center gap-2 text-base font-semibold tracking-tight">
      <span className="flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground">
        <ScaleIcon className="size-4" aria-hidden />
      </span>
      {APP_NAME}
    </span>
  )
}
