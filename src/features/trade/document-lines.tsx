"use client"

import { PlusIcon, Trash2Icon } from "lucide-react"
import {
  Controller,
  useFieldArray,
  useFormContext,
  useFormState,
  useWatch,
  type FieldError as FieldErrorType,
} from "react-hook-form"
import { SelectField } from "@/components/common/select-field"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { PickedBatch, TypedBatch } from "@/features/stock/batch-fields"
import { ItemSelect, type ItemRow } from "@/features/stock/item-select"
import { ScanBox } from "@/features/stock/scan-box"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { AccountChoicesDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { formatRate, gstRatesOn, lineAmounts } from "@/shared/gst"
import {
  formatMoney,
  formatQuantity,
  parseQuantity,
  parseRupees,
  toRupeesText,
} from "@/shared/money"
import {
  DOCUMENT_KINDS,
  type DocumentKind,
  movesGoods,
} from "@/shared/trade/document-kinds"
import type { DocumentFormInput } from "@/shared/trade/document.schema"
import { ONE, piecesOf, rateOfPack, rateOfPiece } from "@/shared/trade/units"
import { parsePercent } from "@/shared/typed-numbers"
import { Locked, type EditLevel } from "./locked"
import { useCustomerRates } from "./use-customer-rates"
import { useItemFacts } from "./use-item-facts"

type Line = DocumentFormInput["lines"][number]

export const EMPTY_ITEM: Line = {
  type: "item",
  item: null,
  accountId: "",
  description: "",
  hsn: "",
  quantity: "1",
  unit: "",
  rate: "",
  discount: "",
  gstRate: "1800",
  batch: "",
  expiresOn: "",
}

export function DocumentLines({
  kind,
  level,
  hasMoved = false,
  isPart = false,
}: {
  kind: DocumentKind
  level?: EditLevel
  /** The goods moved before, with a delivery challan or a goods receipt. */
  hasMoved?: boolean
  /** Made from an order, which keeps what does not go now. */
  isPart?: boolean
}) {
  const { control, getValues, setValue } = useFormContext<DocumentFormInput>()
  const { branches } = useWorkspace()
  const { suggestRate } = useCustomerRates()
  const branchId = useWatch({ control, name: "branchId" })
  const lines = useFieldArray({ control, name: "lines" })
  const { errors } = useFormState({ control, name: "lines" })
  const items = useItemFacts()
  const isSale = DOCUMENT_KINDS[kind].side === "sales"
  // Lines can be added or removed only when the items themselves may change.
  const fixed = level !== undefined && level !== "all"

  /** One more of an item that is there, or a line for it. */
  function addScanned(item: ItemRow): string {
    if (movesGoods(kind) && !item.tracksStock)
      return `${item.name} is not counted in stock, so it cannot go on this paper.`
    const now = getValues("lines")
    const there = now.findIndex(
      // A scan is one piece, so a line in boxes stays as it is.
      (line) => line.type === "item" && line.item?.id === item.id && line.unit === ""
    )
    if (there >= 0) {
      const quantity = formatQuantity((parseQuantity(now[there].quantity) ?? 0) + 1_000)
      setValue(`lines.${there}.quantity`, quantity, { shouldDirty: true })
      return `${item.name}: ${quantity} ${item.unit}`
    }
    const line = {
      ...EMPTY_ITEM,
      item: { id: item.id, name: item.name },
      rate: toRupeesText((isSale ? item.saleRate : item.purchaseRate) ?? 0),
    }
    const empty = now.findIndex((one) => one.type === "item" && !one.item)
    if (empty >= 0) lines.update(empty, line)
    else lines.append(line, { shouldFocus: false })
    if (isSale) void suggestRate(empty >= 0 ? empty : now.length, item.id)
    return `${item.name} added`
  }

  return (
    <section>
      <h2 className="text-lg font-semibold tracking-tight">Items</h2>
      <p className="mt-1 mb-3 text-sm text-muted-foreground">
        {isPart &&
          "This is all that is left on the order. Lower a quantity if only a part goes now. The rest stays on the order."}
      </p>
      {!fixed && (
        <ScanBox
          branchSlug={branches.find((branch) => branch.id === branchId)?.slug ?? null}
          onFound={addScanned}
        />
      )}
      <div className="@container flex flex-col divide-y border-y">
        {lines.fields.map((line, index) => (
          <Locked key={line.id} when={level === "paper" || level === "notes"}>
            <LineFields
              kind={kind}
              index={index}
              items={items}
              hasMoved={hasMoved}
              fixed={fixed}
              onRemove={
                lines.fields.length > 1 && !fixed ? () => lines.remove(index) : undefined
              }
            />
          </Locked>
        ))}
      </div>
      <FieldError className="mt-2" errors={[errors.lines?.root]} />
      <div className="mt-3 flex flex-wrap gap-2" hidden={fixed}>
        <Button type="button" variant="outline" onClick={() => lines.append(EMPTY_ITEM)}>
          <PlusIcon /> Add item
        </Button>
        {!movesGoods(kind) && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => lines.append({ ...EMPTY_ITEM, type: "other" })}
          >
            <PlusIcon /> {isSale ? "Add another charge" : "Add another cost"}
          </Button>
        )}
      </div>
    </section>
  )
}

function LineFields({
  kind,
  index,
  items,
  hasMoved,
  fixed,
  onRemove,
}: {
  kind: DocumentKind
  index: number
  items: Map<string, ItemRow>
  hasMoved: boolean
  /** The item and the quantity stay. */
  fixed: boolean
  onRemove?: () => void
}) {
  const { control } = useFormContext<DocumentFormInput>()
  const line = useWatch({ control, name: `lines.${index}` })
  const item = line.item ? items.get(line.item.id) : undefined
  const pieces = piecesIn(line.quantity, line.unit, item)
  const amount = lineAmounts(
    {
      quantity: parseQuantity(line.quantity) ?? 0,
      rate: parseRupees(line.rate) ?? 0,
      discount: parsePercent(line.discount) ?? 0,
      gstRate: 0,
    },
    false
  ).taxable

  return (
    <div className="grid grid-cols-6 gap-x-3 gap-y-3 py-4 @lg:grid-cols-[1fr_1fr_6rem_1fr_2rem] @3xl:grid-cols-[minmax(0,1fr)_7.5rem_8.5rem_6rem_7.5rem_2rem]">
      <div className="col-span-6 @lg:col-span-5 @3xl:col-span-1">
        {line.type === "item" ? (
          <Locked when={fixed}>
            <ItemField kind={kind} index={index} item={item} hasMoved={hasMoved} />
            {item?.tracksBatches && !hasMoved && BATCH_ON[kind] && (
              <BatchField index={index} itemId={item.id} way={BATCH_ON[kind]} />
            )}
          </Locked>
        ) : (
          <OtherFields kind={kind} index={index} />
        )}
      </div>
      <Locked when={fixed}>
        <NumberField
          index={index}
          name="quantity"
          label="Quantity"
          after={
            line.type === "item" &&
            item &&
            (item.packUnit || line.unit ? (
              <UnitPicker index={index} item={item} />
            ) : (
              item.unit
            ))
          }
          hint={item && line.unit ? `${formatQuantity(pieces)} ${item.unit}` : undefined}
          className="col-span-3 @lg:col-span-1"
        />
      </Locked>
      <NumberField
        index={index}
        name="rate"
        label="Rate"
        before="₹"
        className="col-span-3 @lg:col-span-1"
      />
      <NumberField
        index={index}
        name="discount"
        label="Discount"
        after="%"
        className="col-span-2 @lg:col-span-1"
      />
      <div className="col-span-3 flex flex-col gap-2 text-right @lg:col-span-1">
        <span className="text-sm leading-snug font-medium">Amount</span>
        <output className="text-sm leading-8 font-semibold">{formatMoney(amount)}</output>
      </div>
      <div className="col-span-1 flex items-start justify-end pt-6.5">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Remove line ${index + 1}`}
          disabled={!onRemove}
          onClick={onRemove}
        >
          <Trash2Icon />
        </Button>
      </div>
    </div>
  )
}

/** The papers that move goods, and whether these come or go. */
export const BATCH_ON: Partial<Record<DocumentKind, "in" | "out">> = {
  bill: "in",
  goodsReceipt: "in",
  invoice: "out",
  deliveryChallan: "out",
}

function BatchField({
  index,
  itemId,
  way,
}: {
  index: number
  itemId: string
  way: "in" | "out"
}) {
  const { control, setValue, clearErrors } = useFormContext<DocumentFormInput>()
  const { branches } = useWorkspace()
  const problem = useLineErrors(index)
  const [branchId, batch, expiresOn] = useWatch({
    control,
    name: ["branchId", `lines.${index}.batch`, `lines.${index}.expiresOn`],
  })
  const change = (name: "batch" | "expiresOn", value: string) => {
    setValue(`lines.${index}.${name}`, value, { shouldDirty: true })
    clearErrors(`lines.${index}.${name}`)
  }
  return (
    <div className="mt-3">
      {way === "in" ? (
        <TypedBatch
          id={String(index)}
          batch={batch}
          expiresOn={expiresOn}
          onBatch={(value) => change("batch", value)}
          onExpiresOn={(value) => change("expiresOn", value)}
          problem={problem}
        />
      ) : (
        <PickedBatch
          id={String(index)}
          itemId={itemId}
          branchSlug={branches.find((branch) => branch.id === branchId)?.slug ?? null}
          value={batch}
          onChange={(value) => change("batch", value)}
          onlyFresh
        />
      )}
    </div>
  )
}

function useLineErrors(index: number) {
  const { control } = useFormContext<DocumentFormInput>()
  return useFormState({ control }).errors.lines?.[index]
}

function ItemField({
  kind,
  index,
  item,
  hasMoved,
}: {
  kind: DocumentKind
  index: number
  item: ItemRow | undefined
  hasMoved: boolean
}) {
  const { control, setValue } = useFormContext<DocumentFormInput>()
  const { branches } = useWorkspace()
  const { suggestRate } = useCustomerRates()
  const error = useLineErrors(index)?.item as FieldErrorType | undefined
  const [branchId, quantity, unit] = useWatch({
    control,
    name: ["branchId", `lines.${index}.quantity`, `lines.${index}.unit`],
  })
  const isSale = DOCUMENT_KINDS[kind].side === "sales"
  const short =
    isSale &&
    !hasMoved &&
    item?.tracksStock &&
    piecesIn(quantity, unit, item) > item.stock

  return (
    <Controller
      control={control}
      name={`lines.${index}.item`}
      render={({ field }) => (
        <Field data-invalid={!!error}>
          <FieldLabel htmlFor={`item-${index}`}>Item</FieldLabel>
          <ItemSelect
            id={`item-${index}`}
            onlyStock={movesGoods(kind)}
            branchSlug={branches.find((branch) => branch.id === branchId)?.slug ?? null}
            value={field.value}
            onChange={(picked) => {
              field.onChange(picked && { id: picked.id, name: picked.name })
              setValue(`lines.${index}.unit`, "")
              setValue(`lines.${index}.batch`, "")
              setValue(`lines.${index}.expiresOn`, "")
              const rate = isSale ? picked?.saleRate : picked?.purchaseRate
              if (rate) setValue(`lines.${index}.rate`, toRupeesText(rate))
              if (isSale && picked) void suggestRate(index, picked.id)
            }}
            invalid={!!error}
          />
          <FieldError errors={[error]} />
          {item && !short && (
            <p className="text-xs text-muted-foreground">
              {item.kind === "service" ? "SAC" : "HSN"} {item.hsn}, GST{" "}
              {formatRate(item.gstRate)}
            </p>
          )}
          {item && short && (
            <p className="text-xs font-medium text-due">
              Only {formatQuantity(item.stock)} {item.unit} in stock
            </p>
          )}
        </Field>
      )}
    />
  )
}

/** Something that is not in the item list: delivery on a sale, rent or repairs on a bill. */
function OtherFields({ kind, index }: { kind: DocumentKind; index: number }) {
  const { control, register } = useFormContext<DocumentFormInput>()
  const { settings } = useWorkspace()
  const errors = useLineErrors(index)
  const date = useWatch({ control, name: "date" })
  const branchId = useWatch({ control, name: "branchId" })
  const { branches } = useWorkspace()
  const isSale = DOCUMENT_KINDS[kind].side === "sales"
  const accounts = useApi(
    AccountChoicesDocument,
    {
      at: {
        ...settings.at,
        branch: branches.find((entry) => entry.id === branchId)?.slug ?? null,
      },
      purpose: "costs",
    },
    { enabled: !isSale }
  )
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field data-invalid={!!errors?.description} className="sm:col-span-2">
        <FieldLabel htmlFor={`description-${index}`}>
          {isSale ? "Charge" : "Cost"}
        </FieldLabel>
        <Input
          id={`description-${index}`}
          placeholder={isSale ? "Delivery" : "Shop rent"}
          aria-invalid={!!errors?.description}
          {...register(`lines.${index}.description`)}
        />
        <FieldError errors={[errors?.description]} />
      </Field>
      {isSale ? (
        <Field data-invalid={!!errors?.hsn}>
          <FieldLabel htmlFor={`hsn-${index}`}>HSN or SAC</FieldLabel>
          <Input
            id={`hsn-${index}`}
            inputMode="numeric"
            {...register(`lines.${index}.hsn`)}
          />
          <FieldError errors={[errors?.hsn]} />
        </Field>
      ) : (
        <SelectField
          control={control}
          name={`lines.${index}.accountId`}
          label="Account"
          placeholder="Cost of goods sold"
          options={(accounts.data?.accountChoices ?? []).map((account) => ({
            value: account.id,
            label: account.name,
          }))}
        />
      )}
      <SelectField
        control={control}
        name={`lines.${index}.gstRate`}
        label="GST"
        options={gstRatesOn(date).map((rate) => ({
          value: String(rate),
          label: formatRate(rate),
        }))}
      />
    </div>
  )
}

/** What was typed, in the unit that the stock is counted in. */
const piecesIn = (quantity: string, unit: string, item: ItemRow | undefined) =>
  piecesOf({
    quantity: parseQuantity(quantity) ?? 0,
    perUnit: unit && item?.packSize ? item.packSize : ONE,
  })

/** Pieces or boxes. The rate follows, because it is for one of them. */
function UnitPicker({ index, item }: { index: number; item: ItemRow }) {
  const { control, getValues, setValue } = useFormContext<DocumentFormInput>()
  const unit = useWatch({ control, name: `lines.${index}.unit` })
  const size = item.packSize
  function change(next: string) {
    setValue(`lines.${index}.unit`, next, { shouldDirty: true })
    const rate = parseRupees(getValues(`lines.${index}.rate`))
    if (rate === null || !size) return
    setValue(
      `lines.${index}.rate`,
      toRupeesText(next ? rateOfPack(rate, size) : rateOfPiece(rate, size)),
      { shouldDirty: true }
    )
  }
  return (
    <NativeSelect
      size="sm"
      aria-label="Unit"
      className="-mr-1.5 [&>select]:border-0 [&>select]:bg-transparent [&>select]:pr-7 [&>select]:pl-1 dark:[&>select]:bg-transparent"
      value={unit}
      onChange={(event) => change(event.target.value)}
    >
      <NativeSelectOption value="">{item.unit}</NativeSelectOption>
      {/* One that the paper has stays, also when the item no longer comes in it. */}
      {[...new Set([item.packUnit, unit])].filter(Boolean).map((one) => (
        <NativeSelectOption key={one} value={one}>
          {one}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  )
}

function NumberField({
  index,
  name,
  label,
  before,
  after,
  hint,
  className,
}: {
  index: number
  name: "quantity" | "rate" | "discount"
  label: string
  before?: string
  after?: React.ReactNode
  hint?: string
  className: string
}) {
  const { register } = useFormContext<DocumentFormInput>()
  const error = useLineErrors(index)?.[name]
  const id = `${name}-${index}`
  return (
    <Field data-invalid={!!error} className={className}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <InputGroup>
        {before && (
          <InputGroupAddon>
            <InputGroupText>{before}</InputGroupText>
          </InputGroupAddon>
        )}
        <InputGroupInput
          id={id}
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={!!error}
          {...register(`lines.${index}.${name}`)}
        />
        {after && (
          <InputGroupAddon align="inline-end">
            <InputGroupText>{after}</InputGroupText>
          </InputGroupAddon>
        )}
      </InputGroup>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      <FieldError errors={[error]} />
    </Field>
  )
}
