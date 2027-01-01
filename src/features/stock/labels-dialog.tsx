"use client"

import { useMutation } from "@tanstack/react-query"
import { PrinterIcon } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Choice } from "@/features/settings/choice"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { messageOf } from "@/lib/api"
import { saveLabels } from "@/lib/papers"
import {
  LABEL_PAPER_NAMES,
  LABEL_PAPERS,
  MOST_LABELS,
  type LabelPaper,
} from "@/shared/trade/barcode"

export function LabelsDialog({ itemId }: { itemId: string }) {
  const { at } = useWorkspace()
  const [open, setOpen] = useState(false)
  const [count, setCount] = useState("24")
  const [paper, setPaper] = useState<LabelPaper>("sheet")
  const [withPrice, setWithPrice] = useState(true)
  const number = /^\d{1,4}$/.test(count.trim()) ? Number(count) : 0
  const isWrong = number < 1 || number > MOST_LABELS
  const save = useMutation({
    mutationFn: () => saveLabels({ ...at, itemId, count: number, paper, withPrice }),
    onSuccess: () => setOpen(false),
    onError: (error) => toast.error(messageOf(error)),
  })
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <PrinterIcon /> Print labels
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Print barcode labels</DialogTitle>
          <DialogDescription>
            You get a PDF. Print it at its actual size, not fitted to the page.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field>
            <FieldLabel>Paper</FieldLabel>
            <Choice
              label="Paper"
              value={paper}
              onChange={(value) => setPaper(value as LabelPaper)}
              options={LABEL_PAPERS.map((value) => ({
                value,
                label: LABEL_PAPER_NAMES[value],
              }))}
            />
          </Field>
          <Field data-invalid={isWrong}>
            <FieldLabel htmlFor="label-count">How many</FieldLabel>
            <Input
              id="label-count"
              inputMode="numeric"
              autoComplete="off"
              value={count}
              aria-invalid={isWrong}
              onChange={(event) => setCount(event.target.value)}
            />
            {isWrong && <FieldError>Enter 1 to {MOST_LABELS}.</FieldError>}
          </Field>
          <Field orientation="horizontal">
            <Checkbox
              id="label-price"
              checked={withPrice}
              onCheckedChange={(checked) => setWithPrice(checked === true)}
            />
            <FieldLabel htmlFor="label-price" className="font-normal">
              Print the selling price, with GST
            </FieldLabel>
          </Field>
        </div>
        <DialogFooter>
          <SubmitButton
            type="button"
            size="default"
            pending={save.isPending}
            disabled={save.isPending || isWrong}
            onClick={() => save.mutate()}
          >
            Save PDF
          </SubmitButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
