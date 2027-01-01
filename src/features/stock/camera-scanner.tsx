"use client"

import { useEffect, useEffectEvent, useRef, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/** Part of some browsers, such as Chrome on Android. TypeScript does not know it yet. */
type Detector = { detect: (video: HTMLVideoElement) => Promise<{ rawValue: string }[]> }
type DetectorClass = new (options?: { formats: string[] }) => Detector
const detectorClass = () =>
  (window as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector

export const hasCameraScanner = () =>
  detectorClass() !== undefined && Boolean(navigator.mediaDevices?.getUserMedia)

const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf"]
const LOOK_EVERY = 200
/** The same code again counts as another piece only after it was away for so long. */
const AWAY = 1_200

export function CameraScanner({
  said,
  onScan,
  onClose,
}: {
  said: { text: string; isWrong: boolean } | null
  onScan: (code: string) => void
  onClose: () => void
}) {
  const video = useRef<HTMLVideoElement>(null)
  const [problem, setProblem] = useState("")
  const report = useEffectEvent(onScan)

  useEffect(() => {
    let stopped = false
    let stream: MediaStream | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const seen = new Map<string, number>()

    async function start() {
      const Detector = detectorClass()
      if (!Detector) return
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      })
      // Closed while the browser was still asking.
      if (stopped || !video.current)
        return stream.getTracks().forEach((one) => one.stop())
      video.current.srcObject = stream
      await video.current.play()
      const detector = new Detector({ formats: FORMATS })
      const look = async () => {
        if (stopped || !video.current) return
        // A single picture that cannot be read is no problem. The next one comes at once.
        const found = await detector.detect(video.current).catch(() => [])
        const now = Date.now()
        for (const { rawValue } of found) {
          if (now - (seen.get(rawValue) ?? 0) > AWAY && !stopped) report(rawValue)
          seen.set(rawValue, now)
        }
        timer = setTimeout(look, LOOK_EVERY)
      }
      await look()
    }

    start().catch(() => {
      if (!stopped)
        setProblem("The camera did not open. Allow it for this site in your browser.")
    })
    return () => {
      stopped = true
      clearTimeout(timer)
      stream?.getTracks().forEach((one) => one.stop())
    }
  }, [])

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Scan with the camera</DialogTitle>
          <DialogDescription>
            Hold the barcode in front of the camera. To count one more, take it away and
            show it again.
          </DialogDescription>
        </DialogHeader>
        {problem ? (
          <p className="text-sm text-destructive">{problem}</p>
        ) : (
          <video
            ref={video}
            muted
            playsInline
            className="aspect-video w-full rounded-lg bg-black object-cover"
          />
        )}
        <p
          className={`min-h-5 text-sm ${said?.isWrong ? "text-destructive" : "text-primary"}`}
        >
          {said?.text}
        </p>
      </DialogContent>
    </Dialog>
  )
}
