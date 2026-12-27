import { Progress } from "@/components/ui/progress"
import type { LeaveBalancesQuery } from "@/graphql/generated/graphql"
import { formatDays } from "@/shared/people/half-days"

type Balance = LeaveBalancesQuery["leaveBalances"][number]

/** What is left of each kind of leave this year. Unpaid leave has no limit, so only what was taken. */
export function LeaveBalances({ balances }: { balances: Balance[] }) {
  return (
    <div className="grid gap-6 sm:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]">
      {balances
        .filter((balance) => balance.paid || balance.taken > 0)
        .map((balance) => (
          <div key={balance.leaveTypeId}>
            <p className="mb-2 flex items-baseline justify-between gap-2 text-sm">
              <span>{balance.name}</span>
              <span className="whitespace-nowrap text-muted-foreground">
                {balance.paid ? (
                  <>
                    <b className="text-lg font-semibold text-foreground">
                      {balance.left / 2}
                    </b>{" "}
                    of {balance.given / 2}
                  </>
                ) : (
                  `${formatDays(balance.taken)} taken`
                )}
              </span>
            </p>
            {balance.paid && (
              <Progress
                value={
                  balance.given > 0
                    ? Math.max(0, (balance.left / balance.given) * 100)
                    : 0
                }
                aria-label={`${balance.name} left`}
              />
            )}
            {balance.waiting > 0 && (
              <p className="mt-1.5 text-xs text-muted-foreground">
                {formatDays(balance.waiting)} waiting for approval
              </p>
            )}
          </div>
        ))}
    </div>
  )
}
