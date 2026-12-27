"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { TdsFileDocument } from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { download, fileName } from "@/lib/download"
import { startOfFinancialYear, todayInIndia } from "@/shared/dates"

const QUARTERS = [
  "April to June",
  "July to September",
  "October to December",
  "January to March",
]

/** The figures of a quarter, to prepare the TDS statement on salaries. */
export function TdsDialog() {
  const { at } = useWorkspace().settings
  const thisYear = Number(startOfFinancialYear(todayInIndia()).slice(0, 4))
  const [year, setYear] = useState(thisYear)
  const [quarter, setQuarter] = useState(1)
  const make = useMutation({
    mutationFn: () => callApi(TdsFileDocument, { at, year, quarter }),
    onSuccess: ({ tdsFile }) =>
      download(
        `${fileName("tds", String(year), `q${quarter}`)}.csv`,
        tdsFile,
        "text/csv"
      ),
    onError: (error) => toast.error(messageOf(error)),
  })

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">TDS statement</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>TDS statement on salaries</DialogTitle>
          <DialogDescription>
            Pay and tax of each month with full PAN numbers, from finished payrolls. Keep
            the file safe.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <Field>
            <FieldLabel htmlFor="tds-year">Year starting April</FieldLabel>
            <Input
              id="tds-year"
              type="number"
              min={2015}
              max={thisYear}
              value={year}
              onChange={(event) => setYear(Number(event.target.value) || thisYear)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="tds-quarter">Quarter</FieldLabel>
            <NativeSelect
              id="tds-quarter"
              className="w-full"
              value={quarter}
              onChange={(event) => setQuarter(Number(event.target.value))}
            >
              {QUARTERS.map((label, index) => (
                <NativeSelectOption key={label} value={index + 1}>
                  {label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        </div>
        <SubmitButton
          type="button"
          size="default"
          pending={make.isPending}
          disabled={make.isPending}
          onClick={() => make.mutate()}
        >
          Download the file
        </SubmitButton>
      </DialogContent>
    </Dialog>
  )
}
