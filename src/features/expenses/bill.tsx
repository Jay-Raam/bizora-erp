"use client"

import { useRef } from "react"
import { useMutation } from "@tanstack/react-query"
import { PaperclipIcon } from "lucide-react"
import { toast } from "sonner"
import { FilePreview } from "@/components/common/file-preview"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { messageOf } from "@/lib/api"
import { sendRequest, toForm } from "@/lib/send-form"
import { useRefresh } from "@/lib/use-change"
import { LARGEST_FILE } from "@/shared/people/files"

export const BILL_TYPES = ".pdf,.jpg,.jpeg,.png"

export const billAddress = (organisation: string, expenseId: string) =>
  `/api/expenses/${expenseId}/bill?organisation=${encodeURIComponent(organisation)}`

export async function sendBill(organisation: string, expenseId: string, file: File) {
  if (file.size > LARGEST_FILE) throw new Error("A file can have 4 MB at most.")
  await sendRequest(`/api/expenses/${expenseId}/bill`, () =>
    toForm({ organisation, file })
  )
}

/** The bill that is kept with an expense, shown where one is. */
export function BillPreview({ expenseId }: { expenseId: string }) {
  const { settings } = useWorkspace()
  return (
    <FilePreview
      address={billAddress(settings.at.organisation, expenseId)}
      label="The bill"
    />
  )
}

/** Opens the bill in a drawer at the side. */
export function SeeBill({ expenseId, title }: { expenseId: string; title: string }) {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="outline" size="sm">
          <PaperclipIcon /> See the bill
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full sm:max-w-xl">
        <SheetHeader>
          <SheetTitle className="text-lg">{title}</SheetTitle>
          <SheetDescription>The bill you attached.</SheetDescription>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto px-4 pb-4">
          <BillPreview expenseId={expenseId} />
        </div>
      </SheetContent>
    </Sheet>
  )
}

/** Attaches a photo or PDF of the bill to an expense that has none. */
export function AddBill({ expenseId }: { expenseId: string }) {
  const { settings } = useWorkspace()
  const input = useRef<HTMLInputElement>(null)
  const refresh = useRefresh()
  const add = useMutation({
    mutationFn: (file: File) => sendBill(settings.at.organisation, expenseId, file),
    onSuccess: async () => {
      toast.success("Bill attached")
      await refresh()
    },
    onError: (error) => toast.error(messageOf(error)),
  })
  return (
    <>
      <Input
        ref={input}
        type="file"
        accept={BILL_TYPES}
        aria-label="Photo or PDF of the bill"
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => {
          const [file] = event.target.files ?? []
          if (file) add.mutate(file)
          event.target.value = ""
        }}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={add.isPending}
        onClick={() => input.current?.click()}
      >
        <PaperclipIcon /> {add.isPending ? "Attaching" : "Add the bill"}
      </Button>
    </>
  )
}
