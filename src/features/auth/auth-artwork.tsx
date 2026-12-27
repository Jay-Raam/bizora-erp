import Image from "next/image"
import { cn } from "@/lib/utils"

/** The picture beside the sign-in and register forms. It says nothing that is needed. */
export function AuthArtwork() {
  return (
    <div className="relative size-full overflow-hidden rounded-[1.75rem] bg-neutral-300 dark:brightness-80">
      <Image src="/auth/silver.webp" alt="" fill sizes="50vw" className="object-cover" />
      <Ribbon className="bottom-[21%] rotate-4" words="See the money before it moves" />
      <Ribbon className="bottom-[8%] -rotate-8" words="Every branch, one set of books" />
      <Image
        src="/auth/scales.webp"
        alt=""
        width={855}
        height={1058}
        sizes="50vw"
        className="absolute bottom-[2%] left-1/2 h-[86%] max-h-[52rem] w-auto max-w-[96%] -translate-x-1/2 object-contain object-bottom drop-shadow-2xl"
      />
    </div>
  )
}

/** A slanted band of words that moves along. Twice the same, so that it never runs out. */
function Ribbon({ words, className }: { words: string; className: string }) {
  return (
    <div
      className={cn(
        "absolute -left-[10%] w-[130%] overflow-hidden bg-white/65 py-4 text-xl text-neutral-900 backdrop-blur-md",
        className
      )}
    >
      <div className="flex w-max animate-[keel-ribbon_60s_linear_infinite] motion-reduce:animate-none">
        {["first", "second"].map((half) => (
          <div key={half} className="flex shrink-0">
            {[1, 2, 3, 4].map((turn) => (
              <span key={turn} className="flex items-center gap-6 pr-6 whitespace-nowrap">
                {words}
                <span className="text-xs">✦</span>
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
