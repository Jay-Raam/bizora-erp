"use client"

import { useMutation } from "@tanstack/react-query"
import { QRCodeSVG } from "qrcode.react"
import { useState } from "react"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Choice } from "@/features/settings/choice"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AccountChoicesDocument,
  DocumentSettingsDocument,
  SellAtCounterDocument,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useRefresh } from "@/lib/use-change"
import { useTabState } from "@/lib/use-tab-state"
import { upiLink } from "@/shared/documents/paper-sharing"
import { formatMoney, parseRupees, toRupeesText } from "@/shared/money"
import {
  likelyCash,
  PAY_MODE_LABELS,
  PAY_MODES,
  payableOf,
  type PayMode,
} from "@/shared/trade/counter"
import type { ReceiptFacts } from "./receipt"
import type { Cart, usePrices } from "./use-cart"

const NO_ACCOUNTS: Partial<Record<PayMode, string>> = {}

export function PayPanel({
  cart,
  prices,
  onSold,
}: {
  cart: Cart
  prices: ReturnType<typeof usePrices>
  onSold: (receipt: ReceiptFacts) => void
}) {
  const { settings, branch, organisation } = useWorkspace()
  const { at } = settings
  const refresh = useRefresh()
  const [mode, setMode] = useTabState<PayMode>("mode", "cash")
  const [chosen, setChosen] = useTabState("accounts", NO_ACCOUNTS)
  const [typed, setTyped] = useState("")
  const money = useApi(AccountChoicesDocument, { at, purpose: "money" })
  const accounts = money.data?.accountChoices ?? []
  const usual = mode === "cash" ? "Cash" : "Bank"
  const accountId =
    accounts.find((one) => one.id === chosen[mode])?.id ??
    accounts.find((one) => one.name === usual)?.id ??
    accounts[0]?.id
  const { totals } = prices
  const payable = payableOf(totals.total, mode)
  const given = mode === "cash" && typed.trim() !== "" ? parseRupees(typed) : null
  const isWrong = mode === "cash" && typed.trim() !== "" && given === null
  const isShort = given !== null && given < payable

  const sell = useMutation({
    mutationFn: () =>
      callApi(SellAtCounterDocument, {
        at,
        values: {
          id: cart.id,
          branchId: branch!.id,
          contactId: cart.contact?.id ?? null,
          lines: prices.rows.map((row) => ({
            itemId: row.id,
            quantity: row.amount,
            rate: row.rate!,
          })),
          discount: prices.discount!,
          mode,
          accountId: accountId!,
          payable,
          given,
        },
      }),
    onSuccess: async ({ sellAtCounter: sold }) => {
      onSold({ documentId: sold.documentId, mode, payable: sold.payable, given })
      setTyped("")
      await refresh()
    },
    // The stock or a price may be another one by now.
    onError: () => refresh(),
  })
  const mayFinish =
    prices.isReady &&
    payable > 0 &&
    !!accountId &&
    !isWrong &&
    !isShort &&
    !sell.isPending

  return (
    <aside
      className="flex flex-col gap-4 rounded-xl bg-muted p-5 lg:sticky lg:top-20"
      aria-label="To pay"
    >
      <div>
        <p className="text-sm text-muted-foreground">To pay</p>
        <p className="mt-1 text-5xl font-semibold tracking-tight">
          {formatMoney(payable)}
        </p>
        <p className="mt-1 min-h-5 text-sm text-muted-foreground">
          {totals.cgst + totals.sgst > 0 &&
            `With ${formatMoney(totals.cgst + totals.sgst)} GST`}
          {payable !== totals.total && `, rounded from ${formatMoney(totals.total)}`}
        </p>
      </div>
      <div className="grid grid-cols-3 gap-2" role="group" aria-label="How they pay">
        {PAY_MODES.map((one) => (
          <Button
            key={one}
            variant={one === mode ? "default" : "outline"}
            className={one === mode ? "" : "bg-background"}
            aria-pressed={one === mode}
            onClick={() => {
              setMode(one)
              sell.reset()
            }}
          >
            {PAY_MODE_LABELS[one]}
          </Button>
        ))}
      </div>
      {mode === "cash" && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (mayFinish) sell.mutate()
          }}
        >
          <Field data-invalid={isWrong || isShort}>
            <FieldLabel htmlFor="given">Cash they give you (₹)</FieldLabel>
            <Input
              id="given"
              className="h-11 bg-background text-lg"
              inputMode="decimal"
              autoComplete="off"
              placeholder="Exactly enough"
              value={typed}
              aria-invalid={isWrong || isShort}
              onChange={(event) => setTyped(event.target.value)}
            />
            {isShort && (
              <FieldError>{formatMoney(payable - given)} is missing.</FieldError>
            )}
            {isWrong && <FieldError>Enter an amount.</FieldError>}
          </Field>
          {payable > 0 && (
            <div className="flex flex-wrap gap-2">
              {likelyCash(payable).map((one) => (
                <Button
                  key={one}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="bg-background"
                  onClick={() => setTyped(toRupeesText(one))}
                >
                  {formatMoney(one).replace(/\.00$/, "")}
                </Button>
              ))}
            </div>
          )}
          {given !== null && !isShort && payable > 0 && (
            <p className="text-xl font-semibold" role="status">
              Give back {formatMoney(given - payable)}
            </p>
          )}
        </form>
      )}
      {mode === "upi" && payable > 0 && (
        <UpiCode payable={payable} payee={organisation.name} />
      )}
      {mode === "card" && (
        <p className="text-sm text-muted-foreground">
          Take the card on your card machine first. Bizora only writes it down.
        </p>
      )}
      {accounts.length > 1 && accountId && (
        <Field>
          <FieldLabel className="text-muted-foreground">Goes into</FieldLabel>
          <Choice
            label="Goes into"
            className="w-full bg-background"
            value={accountId}
            onChange={(id) => setChosen((old) => ({ ...old, [mode]: id }))}
            options={accounts.map((one) => ({ value: one.id, label: one.name }))}
          />
        </Field>
      )}
      {sell.isError && <FieldError>{messageOf(sell.error)}</FieldError>}
      <SubmitButton
        type="button"
        pending={sell.isPending}
        disabled={!mayFinish}
        onClick={() => sell.mutate()}
      >
        Finish the sale
      </SubmitButton>
    </aside>
  )
}

/** The customer scans it, and their app knows the amount already. */
function UpiCode({ payable, payee }: { payable: number; payee: string }) {
  const { settings } = useWorkspace()
  const { data } = useApi(DocumentSettingsDocument, { at: settings.at })
  const upi = data?.documentSettings.payment.upi
  if (!data) return null
  if (!upi)
    return (
      <p className="text-sm text-muted-foreground">
        Add your UPI address under Settings, Papers and logo, and a code to scan stands
        here. Until then they can pay to your own sticker.
      </p>
    )
  return (
    <div className="flex flex-col items-center gap-2">
      <QRCodeSVG
        value={upiLink(upi, payee, payable, "Counter")}
        size={176}
        marginSize={2}
        title="UPI code for this amount"
        className="rounded-lg"
      />
      <p className="text-center text-sm text-muted-foreground">
        Finish only when the money has come. Bizora cannot see your bank.
      </p>
    </div>
  )
}
