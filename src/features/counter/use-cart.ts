"use client"

import { useWorkspace } from "@/features/workspace/workspace-context"
import { CustomerRatesDocument, ItemsDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useTabState } from "@/lib/use-tab-state"
import { todayInIndia } from "@/shared/dates"
import { formatQuantity, parseQuantity } from "@/shared/money"
import { counterTotals } from "@/shared/trade/counter"
import type { PickedRecord } from "@/shared/trade/document.schema"
import { parsePercent } from "@/shared/typed-numbers"

/** One customer's goods. Prices are not kept here, so they are always the ones of now. */
export type Cart = {
  /** Goes along with the sale, so that pressing twice sells once. */
  id: string
  contact: PickedRecord | null
  lines: { id: string; name: string; quantity: string }[]
  discount: string
}

const EMPTY: Cart = { id: "", contact: null, lines: [], discount: "" }
const NONE: Cart[] = []

/** The cart stays after a refresh, and others can be put aside while somebody looks for money. */
export function useCart() {
  const [cart, setCart] = useTabState<Cart>("cart", EMPTY)
  const [aside, setAside] = useTabState<Cart[]>("aside", NONE)

  const change = (next: Partial<Cart>) =>
    setCart((old) => ({ ...old, id: old.id || crypto.randomUUID(), ...next }))
  const setQuantity = (id: string, quantity: string) =>
    setCart((old) => ({
      ...old,
      lines: old.lines.map((line) => (line.id === id ? { ...line, quantity } : line)),
    }))

  /** One more of this, and how many that makes. */
  function add(item: PickedRecord): string {
    let now = "1"
    setCart((old) => {
      const there = old.lines.find((line) => line.id === item.id)
      if (there) now = formatQuantity((parseQuantity(there.quantity) ?? 0) + 1_000)
      const line = { id: item.id, name: item.name, quantity: now }
      return {
        ...old,
        id: old.id || crypto.randomUUID(),
        lines: there
          ? old.lines.map((one) => (one === there ? line : one))
          : [...old.lines, line],
      }
    })
    return now
  }

  return {
    cart,
    aside,
    change,
    setQuantity,
    add,
    remove: (id: string) =>
      setCart((old) => ({ ...old, lines: old.lines.filter((line) => line.id !== id) })),
    clear: () => setCart(EMPTY),
    putAside: () => {
      setAside((old) => [...old, cart])
      setCart(EMPTY)
    },
    /** Takes one back, and puts the one on the counter aside instead. */
    takeBack: (id: string) => {
      const wanted = aside.find((one) => one.id === id)
      if (!wanted) return
      setAside((old) => [
        ...old.filter((one) => one.id !== id),
        ...(cart.lines.length > 0 ? [cart] : []),
      ])
      setCart(wanted)
    },
  }
}

/** The goods with their prices, for this customer and this branch. */
export function usePrices(cart: Cart) {
  const { settings, branch } = useWorkspace()
  const ids = cart.lines.map((line) => line.id).sort()
  const enabled = ids.length > 0
  const items = useApi(
    ItemsDocument,
    {
      at: { ...settings.at, branch: branch?.slug ?? null },
      on: todayInIndia(),
      ids,
      first: 100,
    },
    { enabled, keepPrevious: true }
  )
  const rates = useApi(
    CustomerRatesDocument,
    { at: settings.at, contactId: cart.contact?.id ?? null, itemIds: ids },
    { enabled, keepPrevious: true }
  )
  const discount = parsePercent(cart.discount || "0")
  const rows = cart.lines.map((line) => {
    const item = items.data?.items.rows.find((one) => one.id === line.id)
    const rate = rates.data?.customerRates.find((one) => one.itemId === line.id)?.rate
    return { ...line, item, rate, amount: parseQuantity(line.quantity) ?? 0 }
  })
  const totals = counterTotals(
    rows.map((row) => ({
      quantity: row.amount,
      rate: row.rate ?? 0,
      gstRate: row.item?.gstRate ?? 0,
    })),
    discount ?? 0,
    branch?.gstin != null
  )
  const isLoading =
    enabled &&
    (items.isPending ||
      rates.isPending ||
      // The old prices stay on screen meanwhile, but nobody pays them.
      items.isPlaceholderData ||
      rates.isPlaceholderData)
  return {
    rows: rows.map((row, index) => ({ ...row, total: totals.lines[index] })),
    totals,
    discount,
    error: items.error ?? rates.error,
    isReady:
      enabled &&
      !isLoading &&
      discount !== null &&
      rows.every((row) => row.item && row.rate !== undefined && row.amount > 0),
  }
}
