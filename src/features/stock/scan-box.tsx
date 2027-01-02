"use client"

import { CameraIcon, ScanBarcodeIcon } from "lucide-react"
import { useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ItemsDocument } from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useHydrated } from "@/lib/use-hydrated"
import { todayInIndia } from "@/shared/dates"
import { CameraScanner, hasCameraScanner } from "./camera-scanner"
import type { ItemRow } from "./item-select"

/**
 * Takes what a barcode scanner types, which ends with Enter, or what the camera reads. `onFound`
 * puts the item on the paper and says what happened, or why it does not fit.
 */
export function ScanBox({
  branchSlug,
  onFound,
  autoFocus = false,
}: {
  branchSlug: string | null
  onFound: (item: ItemRow) => string
  autoFocus?: boolean
}) {
  const { settings } = useWorkspace()
  const [typed, setTyped] = useState("")
  const [said, setSaid] = useState<{ text: string; isWrong: boolean } | null>(null)
  const [camera, setCamera] = useState(false)
  const hasCamera = useHydrated() && hasCameraScanner()
  /** One after the other, so that fast scans keep their order and none is lost. */
  const queue = useRef(Promise.resolve())

  async function find(code: string) {
    try {
      const { items } = await callApi(ItemsDocument, {
        at: { ...settings.at, branch: branchSlug },
        on: todayInIndia(),
        scanned: code,
        first: 1,
      })
      const [item] = items.rows
      if (item) setSaid({ text: onFound(item), isWrong: false })
      else setSaid({ text: `No item has the barcode or code ${code}.`, isWrong: true })
    } catch (error) {
      setSaid({ text: messageOf(error), isWrong: true })
    }
  }
  const scan = (text: string) => {
    const code = text.trim()
    setTyped("")
    if (code) queue.current = queue.current.then(() => find(code))
  }

  return (
    <div className="mb-3 flex flex-col gap-1.5">
      <div className="flex items-end gap-2">
        <Field className="max-w-sm">
          <FieldLabel htmlFor="scan">Scan a barcode</FieldLabel>
          <InputGroup>
            <InputGroupAddon>
              <ScanBarcodeIcon />
            </InputGroupAddon>
            <InputGroupInput
              id="scan"
              autoFocus={autoFocus}
              autoComplete="off"
              placeholder="Scan, or type it and press Enter"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return
                event.preventDefault()
                scan(typed)
              }}
            />
          </InputGroup>
        </Field>
        {hasCamera && (
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Scan with the camera"
            onClick={() => setCamera(true)}
          >
            <CameraIcon />
          </Button>
        )}
      </div>
      <p
        role="status"
        className={said?.isWrong ? "text-sm text-destructive" : "text-sm text-primary"}
      >
        {said?.text}
      </p>
      {camera && (
        <CameraScanner said={said} onScan={scan} onClose={() => setCamera(false)} />
      )}
    </div>
  )
}
