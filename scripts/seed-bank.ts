import { sql } from "drizzle-orm"
import { inWorkspace } from "@/server/modules/access/workspace"
import { listBankAccounts, loadLines } from "@/server/modules/bank/statements.service"
import type { Session } from "@/server/security/sessions"
import { bankLineSchema, LINES_AT_ONCE } from "@/shared/bank/bank.schema"
import { addDays, todayInIndia } from "@/shared/dates"

const ORGANISATION = "meenakshi-textiles"
const CLIENT = { ip: null, userAgent: "Sample data" }

/**
 * Makes up what the bank would say about the sample books: most of it a day later, the newest
 * entry not yet there, and a charge and interest that nobody wrote down. Runs only once.
 */
export async function addBank(owner: Session) {
  const today = todayInIndia()
  const from = addDays(today, -45)
  await inWorkspace(
    owner,
    CLIENT,
    { organisation: ORGANISATION },
    "bank.add",
    async (workspace) => {
      const [account] = await listBankAccounts(workspace)
      if (!account || account.lastDay) return
      const { rows } = await workspace.tx.execute<{
        date: string
        memo: string
        reference: string
        amount: string
        early: string
      }>(sql`
        select l.date::text as date, e.memo, coalesce(p.reference, '') as reference,
               (l.debit - l.credit)::text as amount,
               (select coalesce(sum(debit - credit), 0)::text from journal_lines
                where org_id = l.org_id and account_id = l.account_id and date < ${from}) as early
        from journal_lines l
        join journal_entries e on e.id = l.entry_id
        left join payments p on p.org_id = e.org_id and p.id = e.source_id
        where l.org_id = ${workspace.access.organisation.id} and l.account_id = ${account.id}
          and l.date >= ${from} and l.date < ${today}
        order by l.date, l.entry_id`)
      if (rows.length < 3) return
      const moves = rows.slice(0, -1).map(({ date, memo, reference, amount }) => ({
        date: addDays(date, 1),
        description: `${Number(amount) > 0 ? "NEFT CR" : "NEFT DR"} ${memo.split(",")[0].toUpperCase()}`,
        reference,
        amount: Number(amount),
      }))
      const middle = moves[Math.floor(moves.length / 2)].date
      moves.push(
        { date: middle, description: "SERVICE CHARGES", reference: "", amount: -590_00 },
        { date: middle, description: "INTEREST CREDIT", reference: "", amount: 1240_00 }
      )
      moves.sort((one, other) => one.date.localeCompare(other.date))
      let balance = Number(rows[0].early)
      const lines = moves.map((move) =>
        bankLineSchema.parse({ ...move, balance: (balance += move.amount) })
      )
      await loadLines(workspace, {
        accountId: account.id,
        statementId: null,
        fileName: "sample-statement.csv",
        lines: lines.slice(0, LINES_AT_ONCE),
      })
    }
  )
}
