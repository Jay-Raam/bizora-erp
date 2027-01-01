import "server-only"
import { and, eq, inArray, isNull, or } from "drizzle-orm"
import { todayInIndia } from "@/shared/dates"
import { CASH_FLOW_LABELS, type AccountValues } from "@/shared/accounting/account.schema"
import { accounts } from "../../db/schema"
import { AppError, isUniqueViolation, notAllowed, notFound } from "../../errors"
import { mayChange, newList } from "../access/branch-lists"
import type { Workspace } from "../access/workspace"
import { findChanges, recordHistory } from "../history/record"
import { listBalances } from "../ledger/balances.service"

const LABELS = {
  code: "Code",
  name: "Name",
  type: "Type",
  description: "Description",
  cashFlow: "In the cash flow",
}

const describe = (account: typeof accounts.$inferSelect) => ({
  ...account,
  cashFlow: CASH_FLOW_LABELS[account.cashFlow],
})

export async function addAccount(
  workspace: Workspace,
  values: AccountValues
): Promise<string> {
  const { tx, access } = workspace
  const branchIds = newList(workspace)
  if (!mayChange(workspace, "account.add", branchIds)) throw notAllowed()
  try {
    const [account] = await tx
      .insert(accounts)
      .values({ ...values, branchIds, orgId: access.organisation.id })
      .returning()
    await recordHistory(workspace, {
      action: "account.added",
      entityType: "account",
      entityId: account.id,
      label: account.name,
      changes: findChanges(LABELS, {}, describe(account)),
    })
    return account.id
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    throw new AppError("CONFLICT", "Another account already has this code.", "code")
  }
}

/** The code and type stay as they are, because past entries and reports depend on them. */
export async function updateAccount(
  workspace: Workspace,
  id: string,
  values: Pick<AccountValues, "name" | "description" | "cashFlow">
) {
  const before = await lockAccount(workspace, id)
  if (!mayChange(workspace, "account.edit", before.branchIds)) throw notAllowed()
  await workspace.tx.update(accounts).set(values).where(eq(accounts.id, id))
  const changes = findChanges(
    {
      name: LABELS.name,
      description: LABELS.description,
      cashFlow: LABELS.cashFlow,
    },
    describe(before),
    describe({ ...before, ...values })
  )
  if (changes.length === 0) return
  await recordHistory(workspace, {
    action: "account.changed",
    entityType: "account",
    entityId: id,
    label: values.name,
    changes,
  })
}

export async function setAccountClosed(
  workspace: Workspace,
  id: string,
  closed: boolean
) {
  const account = await lockAccount(workspace, id)
  if (!mayChange(workspace, "account.delete", account.branchIds)) throw notAllowed()
  if ((account.closedAt !== null) === closed) return
  if (closed && account.systemKey) {
    throw new AppError(
      "CONFLICT",
      "The app posts to this account by itself, so it has to stay open."
    )
  }
  if (closed) {
    const balance = (await listBalances(workspace, "9999-12-31")).find(
      (entry) => entry.id === id
    )
    const now = (await listBalances(workspace, todayInIndia())).find(
      (entry) => entry.id === id
    )
    if (balance?.net || now?.net) {
      throw new AppError(
        "CONFLICT",
        "This account still has a balance. Move it to another account first."
      )
    }
  }
  await workspace.tx
    .update(accounts)
    .set({ closedAt: closed ? new Date() : null })
    .where(eq(accounts.id, id))
  await recordHistory(workspace, {
    action: closed ? "account.closed" : "account.reopened",
    entityType: "account",
    entityId: id,
    label: account.name,
  })
}

async function lockAccount({ tx, access }: Workspace, id: string) {
  const [account] = await tx
    .select()
    .from(accounts)
    .where(and(eq(accounts.orgId, access.organisation.id), eq(accounts.id, id)))
    .for("update")
  if (!account) throw notFound("The account")
  return account
}

/** Accounts for a payment, for the cost of a bill line, a stock difference or a fixed asset. */
export async function listAccountChoices(
  { tx, access }: Workspace,
  purpose: "money" | "costs" | "stock" | "assets"
) {
  const own = isNull(accounts.systemKey)
  const fits = {
    money: eq(accounts.holdsMoney, true),
    costs: or(
      eq(accounts.type, "expense"),
      and(eq(accounts.type, "asset"), own, eq(accounts.holdsMoney, false))
    ),
    stock: or(
      eq(accounts.systemKey, "stock_differences"),
      and(own, inArray(accounts.type, ["expense", "equity"]))
    ),
    assets: and(eq(accounts.type, "asset"), own, eq(accounts.holdsMoney, false)),
  }[purpose]
  return tx
    .select({ id: accounts.id, name: accounts.name })
    .from(accounts)
    .where(
      and(eq(accounts.orgId, access.organisation.id), isNull(accounts.closedAt), fits)
    )
    .orderBy(accounts.code)
}
