"use client"

import { useCallback, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { DownloadIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"

/** A PDF longer than this is shown in part, and can be downloaded whole. */
const MOST_PAGES = 10

/**
 * Shows a kept photo or PDF inside the app. The file itself is never opened as a page: a photo is
 * drawn as a picture, and a PDF is drawn page by page, so nothing inside it can run.
 */
export function FilePreview({ address, label }: { address: string; label: string }) {
  const query = useQuery({
    queryKey: ["file", address],
    queryFn: async () => {
      const response = await fetch(address)
      if (!response.ok) throw new Error("The file could not be fetched.")
      return response.blob()
    },
    // A kept file seldom changes, and each fetch counts towards a limit.
    staleTime: 5 * 60_000,
  })

  return (
    <div className="flex flex-col items-start gap-2">
      {query.isPending && <Skeleton className="h-64 w-full" />}
      {query.isError && <p className="text-sm text-destructive">{query.error.message}</p>}
      {query.data && <ShownFile key={address} file={query.data} label={label} />}
      <Button variant="outline" size="sm" asChild>
        <a href={address} download>
          <DownloadIcon /> Download
        </a>
      </Button>
    </div>
  )
}

/** A photo or PDF that is here already. Shows nothing for other files. */
export function ShownFile({ file, label }: { file: Blob; label: string }) {
  if (file.type.startsWith("image/")) return <Picture file={file} label={label} />
  if (file.type === "application/pdf") return <Pages file={file} label={label} />
  return null
}

function Picture({ file, label }: { file: Blob; label: string }) {
  // The address of the picture lives as long as the picture is on the screen.
  const show = useCallback(
    (image: HTMLImageElement) => {
      const address = URL.createObjectURL(file)
      image.src = address
      return () => URL.revokeObjectURL(address)
    },
    [file]
  )
  return (
    // A file from the person's own records, which Next's image service never sees.
    // eslint-disable-next-line @next/next/no-img-element
    <img ref={show} alt={label} className="w-full rounded-lg border" />
  )
}

function Pages({ file, label }: { file: Blob; label: string }) {
  const [failed, setFailed] = useState(false)
  const draw = useCallback(
    (box: HTMLDivElement) => {
      let gone = false
      drawPages(box, file, () => gone).catch(() => !gone && setFailed(true))
      return () => {
        gone = true
        box.replaceChildren()
      }
    },
    [file]
  )
  if (failed)
    return (
      <p className="text-sm text-muted-foreground">
        This PDF cannot be shown here. Download it instead.
      </p>
    )
  return (
    <div
      ref={draw}
      role="img"
      aria-label={label}
      className="flex min-h-64 w-full flex-col gap-3 [&>canvas]:h-auto [&>canvas]:w-full [&>canvas]:rounded-lg [&>canvas]:border [&>canvas]:bg-white"
    />
  )
}

async function drawPages(box: HTMLDivElement, file: Blob, isGone: () => boolean) {
  // Fetched only when a PDF is shown.
  const { getDocumentProxy, registerImageDecoders } = await import("unpdf")
  // For scanned pages.
  registerImageDecoders()
  const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()))
  for (let number = 1; number <= Math.min(pdf.numPages, MOST_PAGES); number++) {
    const page = await pdf.getPage(number)
    if (isGone()) return
    // Sharp on a phone too, without making huge pictures.
    const wanted = (box.clientWidth || 600) * Math.min(window.devicePixelRatio, 2)
    const viewport = page.getViewport({
      scale: wanted / page.getViewport({ scale: 1 }).width,
    })
    const canvas = document.createElement("canvas")
    canvas.width = viewport.width
    canvas.height = viewport.height
    await page.render({ canvas, viewport }).promise
    if (isGone()) return
    box.append(canvas)
  }
}
