"use client"

import { useState } from "react"
import { ConfirmButton } from "@/components/common/confirm-button"
import { DividedList } from "@/components/common/divided-list"
import { Facts } from "@/components/common/facts"
import { LoadError } from "@/components/common/load-error"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { RecordApproval } from "@/features/approvals/record-approval"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  PersonPayDocument,
  RemovePayExtraDocument,
  RemoveSalaryDocument,
  type PersonPayQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { formatDate, formatMonth, startOfMonth, todayInIndia } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import { EXTRA_KINDS } from "@/shared/payroll/extras"
import { TAX_REGIMES } from "@/shared/payroll/payroll.schema"
import { ExtraDialog } from "./extra-dialog"
import { GiveLoanDialog, ReceiveLoanDialog } from "./loan-dialogs"
import { PayDetailsDialog } from "./pay-details-dialog"
import { PayslipList } from "./payslip-list"
import { SalaryDialog } from "./salary-dialog"
import { SettlementDialog } from "./settlement-dialog"
import { TaxDetailsDialog } from "./tax-details-dialog"

type Pay = PersonPayQuery["personPay"]
type Employee = { id: string; name: string; joinedOn: string; branchId: string }
type Open =
  | "salary"
  | "details"
  | "tax"
  | "extra"
  | "settlement"
  | "loan"
  | { loan: Pay["loans"][number] }

/** Everything about the pay of one person. The server notes who looks at it. */
export function PersonPay({
  employee,
  mayChange,
}: {
  employee: Employee
  mayChange: boolean
}) {
  const { at } = useWorkspace().settings
  const query = useApi(PersonPayDocument, { at, employeeId: employee.id })
  const [open, setOpen] = useState<Open | null>(null)
  if (query.isPending) return <Skeleton className="h-80" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const pay = query.data.personPay
  const close = () => setOpen(null)
  const change = (what: Open, label: string) =>
    mayChange && (
      <Button variant="outline" size="sm" onClick={() => setOpen(what)}>
        {label}
      </Button>
    )

  return (
    <div className="grid gap-10 lg:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-10">
        <Part title="Salary" action={change("salary", "Change salary")}>
          <Salaries salaries={pay.salaries} mayChange={mayChange} />
        </Part>
        <Part title="In one month only" action={change("extra", "Add")}>
          <Extras extras={pay.extras} mayChange={mayChange} />
          <div className="mt-2">{change("settlement", "Gratuity and leave pay")}</div>
        </Part>
        <Part title="Loans" action={change("loan", "Give loan")}>
          <Loans
            loans={pay.loans}
            onReceive={mayChange ? (loan) => setOpen({ loan }) : undefined}
          />
        </Part>
      </div>
      <div className="flex min-w-0 flex-col gap-10">
        <Part title="Bank, tax and insurance" action={change("details", "Change")}>
          <Details profile={pay.profile} />
        </Part>
        <Part
          title={`Income tax ${pay.declaration.year}`}
          action={change("tax", "Change")}
        >
          <Declaration declaration={pay.declaration} />
        </Part>
        <Part title="Payslips">
          {pay.payslips.length === 0 ? (
            <Nothing>None yet.</Nothing>
          ) : (
            <PayslipList rows={pay.payslips} path="/people/payslips" />
          )}
        </Part>
      </div>
      {open === "salary" && (
        <SalaryDialog
          employee={employee}
          last={pay.salaries.find((salary) => salary.status === "approved")}
          onClose={close}
        />
      )}
      {open === "details" && (
        <PayDetailsDialog employee={employee} profile={pay.profile} onClose={close} />
      )}
      {open === "tax" && (
        <TaxDetailsDialog
          employee={employee}
          declaration={pay.declaration}
          onClose={close}
        />
      )}
      {open === "extra" && <ExtraDialog employee={employee} onClose={close} />}
      {open === "settlement" && <SettlementDialog employee={employee} onClose={close} />}
      {open === "loan" && <GiveLoanDialog employee={employee} onClose={close} />}
      {open !== null && typeof open === "object" && (
        <ReceiveLoanDialog loan={open.loan} onClose={close} />
      )}
    </div>
  )
}

function Part({
  title,
  action,
  children,
}: {
  title: string
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section>
      <div className="mb-3 flex min-h-8 items-center justify-between gap-4">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

const Nothing = ({ children }: { children: React.ReactNode }) => (
  <p className="text-sm text-muted-foreground">{children}</p>
)

function Salaries({
  salaries,
  mayChange,
}: {
  salaries: Pay["salaries"]
  mayChange: boolean
}) {
  const { at } = useWorkspace().settings
  const remove = useChange(RemoveSalaryDocument, "Salary removed")
  const today = todayInIndia()
  const now = salaries.find(
    (salary) => salary.status === "approved" && salary.startsOn <= today
  )
  if (salaries.length === 0)
    return <Nothing>No salary yet. Without one there is no payslip.</Nothing>
  return (
    <>
      {now && (
        <div className="mb-5">
          <p className="text-3xl font-semibold tracking-tight">
            {formatMoney(now.total)}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            in a full month, since {formatDate(now.startsOn)}
          </p>
          <Facts
            className="mt-4 sm:grid-cols-3"
            facts={now.lines.map((line) => ({
              label: line.name,
              value: formatMoney(line.amount),
            }))}
          />
        </div>
      )}
      {salaries.length > (now ? 1 : 0) && (
        <DividedList>
          {salaries
            .filter((salary) => salary !== now)
            .map((salary) => (
              <Item key={salary.id} className="px-1 py-3">
                <ItemContent>
                  <ItemTitle>
                    {formatMoney(salary.total)}
                    {salary.status === "approval" && (
                      <Badge variant="secondary">In approval</Badge>
                    )}
                  </ItemTitle>
                  <ItemDescription>
                    From {formatDate(salary.startsOn)}. {salary.reason}
                  </ItemDescription>
                  {salary.status === "approval" && (
                    <RecordApproval kind="salary" id={salary.id} />
                  )}
                </ItemContent>
                {mayChange &&
                  (salary.status === "approval" || salary.startsOn > today) && (
                    <ItemActions>
                      <ConfirmButton
                        label="Remove"
                        title="Remove this salary?"
                        description="The salary before it goes on."
                        confirmLabel="Remove salary"
                        disabled={remove.isPending}
                        onConfirm={() => remove.mutate({ at, id: salary.id })}
                      />
                    </ItemActions>
                  )}
              </Item>
            ))}
        </DividedList>
      )}
    </>
  )
}

function Extras({ extras, mayChange }: { extras: Pay["extras"]; mayChange: boolean }) {
  const { at } = useWorkspace().settings
  const remove = useChange(RemovePayExtraDocument, "Removed")
  const lastMonth = startOfMonth(todayInIndia()).slice(0, 7)
  if (extras.length === 0)
    return <Nothing>Bonus, arrears, expenses or a deduction appear here.</Nothing>
  return (
    <DividedList>
      {extras.map((extra) => (
        <Item key={extra.id} className="flex-nowrap px-1 py-3">
          <ItemContent className="min-w-0">
            <ItemTitle>{extra.label || EXTRA_KINDS[extra.kind].label}</ItemTitle>
            <ItemDescription>
              {EXTRA_KINDS[extra.kind].label}, {formatMonth(extra.month)}
            </ItemDescription>
          </ItemContent>
          <span className="font-medium tabular-nums">
            {EXTRA_KINDS[extra.kind].paid ? "" : "−"}
            {formatMoney(extra.amount)}
          </span>
          {mayChange && extra.month >= lastMonth && (
            <ItemActions>
              <Button
                variant="ghost"
                size="sm"
                disabled={remove.isPending}
                onClick={() => remove.mutate({ at, id: extra.id })}
              >
                Remove
              </Button>
            </ItemActions>
          )}
        </Item>
      ))}
    </DividedList>
  )
}

function Loans({
  loans,
  onReceive,
}: {
  loans: Pay["loans"]
  onReceive?: (loan: Pay["loans"][number]) => void
}) {
  if (loans.length === 0) return <Nothing>None.</Nothing>
  return (
    <DividedList>
      {loans.map((loan) => (
        <Item key={loan.id} className="px-1 py-3">
          <ItemContent className="min-w-0">
            <ItemTitle>
              {loan.left > 0 ? `${formatMoney(loan.left)} open` : "Paid back"}
            </ItemTitle>
            <ItemDescription>
              {formatMoney(loan.amount)} on {formatDate(loan.givenOn)},{" "}
              {formatMoney(loan.monthly)} back each month
              {loan.note && `. ${loan.note}`}
            </ItemDescription>
          </ItemContent>
          {onReceive && loan.left > 0 && (
            <ItemActions>
              <Button variant="ghost" size="sm" onClick={() => onReceive(loan)}>
                Paid back
              </Button>
            </ItemActions>
          )}
        </Item>
      ))}
    </DividedList>
  )
}

function Details({ profile }: { profile: Pay["profile"] }) {
  const ending = (has: boolean, end: string) => (has ? `•••• ${end}` : "Missing")
  const memberships = [
    profile.pf && (profile.pfOnAll ? "PF on all wages" : "PF"),
    profile.pf && profile.pension && "pension fund",
    profile.esi && "ESI",
    profile.professionalTax && "professional tax",
  ].filter(Boolean)
  return (
    <Facts
      className="sm:grid-cols-2"
      facts={[
        { label: "Bank account", value: ending(profile.hasAccount, profile.accountEnd) },
        { label: "IFSC", value: profile.ifsc || "Missing" },
        { label: "PAN", value: ending(profile.hasPan, profile.panEnd) },
        { label: "UAN for PF", value: profile.uan || "Missing" },
        { label: "ESI number", value: profile.esiNumber || "Missing" },
        { label: "Takes part in", value: memberships.join(", ") || "Nothing" },
      ]}
    />
  )
}

function Declaration({ declaration }: { declaration: Pay["declaration"] }) {
  return (
    <Facts
      className="sm:grid-cols-2"
      facts={[
        { label: "Which rules", value: TAX_REGIMES[declaration.regime] },
        {
          label: "Deductions",
          value:
            declaration.regime === "old" ? formatMoney(declaration.deductions) : null,
        },
        {
          label: "Earned earlier this year",
          value: formatMoney(declaration.earlierIncome),
        },
        { label: "Tax taken off for it", value: formatMoney(declaration.earlierTax) },
      ]}
    />
  )
}
