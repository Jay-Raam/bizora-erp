"use client"

import { MinusIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { ViewTab } from "@/components/common/view-tab"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Tabs, TabsList } from "@/components/ui/tabs"
import { ContactSelect } from "@/features/contacts/contact-select"
import { ItemSelect, type ItemRow } from "@/features/stock/item-select"
import { ScanBox } from "@/features/stock/scan-box"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { messageOf } from "@/lib/api"
import { useTabState } from "@/lib/use-tab-state"
import { formatMoney, formatQuantity, parseQuantity } from "@/shared/money"
import { CounterDay } from "./counter-day"
import { PayPanel } from "./pay-panel"
import { ReceiptDialog, type ReceiptFacts } from "./receipt"
import { useCart, usePrices, type Cart } from "./use-cart"

/** Scan, take the money, next customer. */
export function CounterScreen() {
  const { can, branch } = useWorkspace()
  const [view, setView] = useTabState<"sell" | "today">("view", "sell")
  if (!can("invoice.add") || !can("receipt.add")) return <NoAccess what="the counter" />
  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Counter" description={branch ? branch.name : undefined}>
        <Tabs value={view} onValueChange={(next) => setView(next as "sell" | "today")}>
          <TabsList>
            <ViewTab value="sell">Sell</ViewTab>
            <ViewTab value="today">Today</ViewTab>
          </TabsList>
        </Tabs>
      </PageHeader>
      {!branch ? (
        <p className="text-sm text-muted-foreground">
          Choose one branch at the top left. A counter stands in one shop, with its own
          stock and its own drawer.
        </p>
      ) : view === "sell" ? (
        <Sell />
      ) : (
        <CounterDay />
      )}
    </div>
  )
}

const toScan = () => document.getElementById("scan")?.focus()

function Sell() {
  const { branch } = useWorkspace()
  const { cart, aside, ...carts } = useCart()
  const prices = usePrices(cart)
  const [receipt, setReceipt] = useState<ReceiptFacts | null>(null)
  /** A new box after each pick, because the picked item goes onto the counter. */
  const [picks, setPicks] = useState(0)
  const add = (item: ItemRow) => `${item.name}: ${carts.add(item)}`

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex min-w-0 flex-col gap-4">
        <div className="grid items-start gap-x-4 sm:grid-cols-2">
          <ScanBox branchSlug={branch!.slug} onFound={add} autoFocus />
          <Field>
            <FieldLabel htmlFor="counter-item">Or find it by name</FieldLabel>
            <ItemSelect
              key={picks}
              id="counter-item"
              branchSlug={branch!.slug}
              value={null}
              onChange={(item) => {
                if (!item) return
                add(item)
                setPicks(picks + 1)
                toScan()
              }}
              invalid={false}
            />
          </Field>
        </div>
        {prices.error && (
          <p className="text-sm text-destructive">{messageOf(prices.error)}</p>
        )}
        {cart.lines.length === 0 ? (
          <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
            Scan the first thing.
          </p>
        ) : (
          <ul className="divide-y border-y">
            {prices.rows.map((row) => (
              <Line
                key={row.id}
                row={row}
                onQuantity={(quantity) => carts.setQuantity(row.id, quantity)}
                onRemove={() => carts.remove(row.id)}
              />
            ))}
          </ul>
        )}
        {cart.lines.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_8rem]">
            <Field>
              <FieldLabel htmlFor="counter-contact">
                Customer, if you know them
              </FieldLabel>
              <ContactSelect
                id="counter-contact"
                side="sales"
                branchSlug={branch!.slug}
                value={cart.contact}
                onChange={(contact) => carts.change({ contact })}
                invalid={false}
              />
            </Field>
            <Field data-invalid={prices.discount === null}>
              <FieldLabel htmlFor="counter-discount">Discount %</FieldLabel>
              <Input
                id="counter-discount"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0"
                value={cart.discount}
                aria-invalid={prices.discount === null}
                onChange={(event) => carts.change({ discount: event.target.value })}
              />
              {prices.discount === null && <FieldError>Use 0 to 100.</FieldError>}
            </Field>
          </div>
        )}
        <div className="flex flex-wrap gap-2 empty:hidden">
          {cart.lines.length > 0 && (
            <>
              <Button
                variant="outline"
                onClick={() => {
                  carts.putAside()
                  toScan()
                }}
              >
                Put aside
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  carts.clear()
                  toScan()
                }}
              >
                Empty it
              </Button>
            </>
          )}
          {aside.map((one) => (
            <Button key={one.id} variant="outline" onClick={() => carts.takeBack(one.id)}>
              Take back: {describe(one)}
            </Button>
          ))}
        </div>
      </div>
      <PayPanel
        cart={cart}
        prices={prices}
        onSold={(sold) => {
          setReceipt(sold)
          carts.clear()
        }}
      />
      {receipt && (
        <ReceiptDialog
          facts={receipt}
          isNew
          onClose={() => {
            setReceipt(null)
            // After the dialog gave the focus back.
            setTimeout(toScan, 50)
          }}
        />
      )}
    </div>
  )
}

const describe = ({ contact, lines }: Cart) =>
  contact?.name ??
  `${lines[0].name}${lines.length > 1 ? ` and ${lines.length - 1} more` : ""}`

function Line({
  row,
  onQuantity,
  onRemove,
}: {
  row: ReturnType<typeof usePrices>["rows"][number]
  onQuantity: (quantity: string) => void
  onRemove: () => void
}) {
  const { item } = row
  const short = item?.tracksStock && row.amount > item.stock
  const step = (by: number) =>
    onQuantity(formatQuantity(Math.max((parseQuantity(row.quantity) ?? 0) + by, 1_000)))
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-full sm:basis-40">
        <p className="truncate font-medium">{row.name}</p>
        {item && short ? (
          <p className="text-xs font-medium text-due">
            Only {formatQuantity(item.stock)} {item.unit} in stock
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            {item && row.rate !== undefined
              ? `${formatMoney(row.rate)} each, ${item.gstRate / 100}% GST on top`
              : "Looking for the price"}
          </p>
        )}
      </div>
      <div className="flex items-center gap-1">
        <Button
          variant="outline"
          size="icon"
          aria-label={`One less of ${row.name}`}
          onClick={() => step(-1_000)}
        >
          <MinusIcon />
        </Button>
        <Input
          className="w-16 text-center"
          inputMode="decimal"
          autoComplete="off"
          aria-label={`Quantity of ${row.name}`}
          aria-invalid={row.amount <= 0}
          value={row.quantity}
          onChange={(event) => onQuantity(event.target.value)}
        />
        <Button
          variant="outline"
          size="icon"
          aria-label={`One more of ${row.name}`}
          onClick={() => step(1_000)}
        >
          <PlusIcon />
        </Button>
      </div>
      <p className="ml-auto text-right font-semibold sm:w-24">{formatMoney(row.total)}</p>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Remove ${row.name}`}
        onClick={onRemove}
      >
        <Trash2Icon />
      </Button>
    </li>
  )
}
