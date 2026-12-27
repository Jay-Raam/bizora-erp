"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { PlusIcon, XIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Choice } from "@/features/settings/choice"
import { PayDialog } from "@/features/payroll/pay-dialog"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SavePayRuleDocument } from "@/graphql/generated/graphql"
import { ApiError, callApi, messageOf } from "@/lib/api"
import { useRefresh } from "@/lib/use-change"
import { startOfMonth, todayInIndia } from "@/shared/dates"
import { parseRupees } from "@/shared/money"
import { payRuleSchema, RULE_KINDS } from "@/shared/payroll/rules.schema"
import { parsePercent } from "@/shared/typed-numbers"
import type { NewRule, Rule } from "./payroll-settings"
import { readRule } from "./rule-text"

/**
 * The rates of any kind as a form. Each value is one box, named by its place in the document,
 * so a new kind of rate needs only its labels here.
 */
type Box = { path: (string | number)[]; label: string; is: "money" | "rate" }
type Table = {
  path: string[]
  title: string
  columns: { key: string; label: string; is: "money" | "rate"; optional?: true }[]
}

const money = (label: string, ...path: string[]): Box => ({ path, label, is: "money" })
const rate = (label: string, ...path: string[]): Box => ({ path, label, is: "rate" })
const slabs = (title: string, ...path: string[]): Table => ({
  path,
  title,
  columns: [
    { key: "above", label: "Above", is: "money" },
    { key: "rate", label: "Rate %", is: "rate" },
  ],
})

const FORMS: Record<Rule["kind"], { boxes: Box[]; tables: Table[] }> = {
  pf: {
    boxes: [
      money("Wages up to", "limit"),
      rate("Employee %", "employee"),
      rate("Company %", "employer"),
      rate("Of that, pension %", "pension"),
      rate("Insurance %", "insurance"),
      rate("Charges %", "admin"),
    ],
    tables: [],
  },
  esi: {
    boxes: [
      money("Wages up to", "limit"),
      money("With a disability", "limitDisabled"),
      rate("Employee %", "employee"),
      rate("Company %", "employer"),
    ],
    tables: [],
  },
  pt: {
    boxes: [],
    tables: [
      {
        path: ["slabs"],
        title: "Steps",
        columns: [
          { key: "above", label: "Pay above", is: "money" },
          { key: "amount", label: "Tax", is: "money" },
          { key: "february", label: "In February", is: "money", optional: true },
        ],
      },
    ],
  },
  tax: {
    boxes: [
      money("New rules: taken off first", "new", "standardDeduction"),
      money("New rules: no tax up to", "new", "rebateUpTo"),
      money("New rules: rebate at most", "new", "rebateMost"),
      money("Old rules: taken off first", "old", "standardDeduction"),
      money("Old rules: no tax up to", "old", "rebateUpTo"),
      money("Old rules: rebate at most", "old", "rebateMost"),
      rate("Cess %", "cess"),
      rate("Without a PAN %", "withoutPan"),
    ],
    tables: [
      slabs("New rules", "new", "slabs"),
      slabs("New rules, surcharge", "new", "surcharge"),
      slabs("Old rules", "old", "slabs"),
      slabs("Old rules from 60", "old", "slabs60"),
      slabs("Old rules from 80", "old", "slabs80"),
      slabs("Old rules, surcharge", "old", "surcharge"),
    ],
  },
}

/** Money and rates are both whole hundredths, so one way of writing them is enough. */
const toText = (value: unknown) => (typeof value === "number" ? String(value / 100) : "")
type Node = { [key: string]: Node } & unknown
const read = (values: unknown, path: (string | number)[]) =>
  path.reduce<unknown>((node, key) => (node as Node | undefined)?.[key], values)

export function RuleDialog({ rule, onClose }: { rule: NewRule; onClose: () => void }) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const { boxes, tables } = FORMS[rule.kind]
  const isNewPlace = rule.kind === "pt" && rule.place === ""
  const [place, setPlace] = useState(rule.place)
  const [period, setPeriod] = useState(() => {
    const current = readRule(rule)
    return current.kind === "pt" ? current.values.period : "month"
  })
  const [startsOn, setStartsOn] = useState(startOfMonth(todayInIndia()))
  const [typed, setTyped] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      boxes.map((box) => [box.path.join("."), toText(read(rule.values, box.path))])
    )
  )
  const [rows, setRows] = useState<Record<string, Record<string, string>[]>>(() =>
    Object.fromEntries(
      tables.map((table) => [
        table.path.join("."),
        ((read(rule.values, table.path) ?? []) as Record<string, number>[]).map((row) =>
          Object.fromEntries(table.columns.map(({ key }) => [key, toText(row[key])]))
        ),
      ])
    )
  )

  const save = useMutation({
    mutationFn: () => {
      // Begins with what is saved, so that values without a box stay as they are.
      const values = structuredClone(rule.values) as Node
      const set = (path: (string | number)[], value: unknown) => {
        const parent = read(values, path.slice(0, -1)) as Node
        parent[path[path.length - 1]] = value as Node
      }
      for (const box of boxes)
        set(box.path, parse(typed[box.path.join(".")], box.is, box.label))
      for (const table of tables)
        set(
          table.path,
          rows[table.path.join(".")].map((row) =>
            Object.fromEntries(
              table.columns
                .filter(({ key, optional }) => !optional || row[key].trim() !== "")
                .map(({ key, is, label }) => [
                  key,
                  parse(row[key], is, `${table.title}, ${label}`),
                ])
            )
          )
        )
      if (rule.kind === "pt") set(["period"], period)
      const checked = payRuleSchema.safeParse({ kind: rule.kind, values })
      if (!checked.success) throw new ApiError(checked.error.issues[0].message, "INVALID")
      return callApi(SavePayRuleDocument, {
        at,
        rule: { ...checked.data, place, startsOn },
      })
    },
    onSuccess: async () => {
      toast.success("Rates saved")
      onClose()
      await refresh()
    },
  })
  const setCell = (name: string, index: number, key: string, text: string) =>
    setRows({
      ...rows,
      [name]: rows[name].map((row, at) => (at === index ? { ...row, [key]: text } : row)),
    })

  return (
    <PayDialog
      wide
      title={[RULE_KINDS[rule.kind], rule.place || (isNewPlace && "new place")]
        .filter(Boolean)
        .join(": ")}
      description="Take the numbers from the official notification. Months before the first day keep the old ones."
      submitLabel="Save rates"
      pending={save.isPending}
      onSubmit={(event) => {
        event.preventDefault()
        save.mutate()
      }}
      onClose={onClose}
    >
      {isNewPlace && (
        <Field>
          <FieldLabel htmlFor="rule-place">Place</FieldLabel>
          <Input
            id="rule-place"
            placeholder="Tamil Nadu, Madurai"
            value={place}
            onChange={(event) => setPlace(event.target.value)}
          />
        </Field>
      )}
      {rule.kind === "pt" && (
        <Field>
          <FieldLabel>Counted on the pay of</FieldLabel>
          <Choice
            label="Counted on the pay of"
            value={period}
            onChange={(next) => setPeriod(next === "half" ? "half" : "month")}
            options={[
              { value: "month", label: "Each month" },
              { value: "half", label: "Half a financial year" },
            ]}
          />
        </Field>
      )}
      <Field>
        <FieldLabel htmlFor="rule-from">First day</FieldLabel>
        <Input
          id="rule-from"
          type="date"
          value={startsOn}
          onChange={(event) => setStartsOn(event.target.value)}
        />
      </Field>
      {boxes.length > 0 && (
        <div className="grid grid-cols-2 items-end gap-4">
          {boxes.map((box) => {
            const name = box.path.join(".")
            return (
              <Field key={name}>
                <FieldLabel htmlFor={name}>{box.label}</FieldLabel>
                <Input
                  id={name}
                  inputMode="decimal"
                  value={typed[name]}
                  onChange={(event) => setTyped({ ...typed, [name]: event.target.value })}
                />
              </Field>
            )
          })}
        </div>
      )}
      {tables.map((table) => {
        const name = table.path.join(".")
        return (
          <fieldset key={name}>
            <legend className="mb-2 text-sm font-medium">{table.title}</legend>
            <div className="flex flex-col gap-2">
              {rows[name].map((row, index) => (
                <div key={index} className="flex items-center gap-2">
                  {table.columns.map((column) => (
                    <Input
                      key={column.key}
                      aria-label={`${table.title}, step ${index + 1}, ${column.label}`}
                      placeholder={column.label}
                      inputMode="decimal"
                      value={row[column.key]}
                      onChange={(event) =>
                        setCell(name, index, column.key, event.target.value)
                      }
                    />
                  ))}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove step ${index + 1}`}
                    onClick={() =>
                      setRows({
                        ...rows,
                        [name]: rows[name].filter((_, at) => at !== index),
                      })
                    }
                  >
                    <XIcon />
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="self-start"
                onClick={() =>
                  setRows({
                    ...rows,
                    [name]: [
                      ...rows[name],
                      Object.fromEntries(table.columns.map(({ key }) => [key, ""])),
                    ],
                  })
                }
              >
                <PlusIcon /> Add step
              </Button>
            </div>
          </fieldset>
        )
      })}
      {save.isError && <FieldError>{messageOf(save.error)}</FieldError>}
    </PayDialog>
  )
}

function parse(text: string, is: "money" | "rate", label: string): number {
  const value = is === "money" ? parseRupees(text) : parsePercent(text)
  if (value === null || text.trim() === "")
    throw new ApiError(`Check "${label}". It has to be a number.`, "INVALID")
  return value
}
