# Architecture

One Next.js project holds the screens and the backend. A second process from the same code does background work.

```
Browser -> Next.js pages ------------------.
   |                                       |
   '-----> /api/graphql -> access rule -> service -> PostgreSQL
                                           |
                              Redis: sessions, codes, limits

Background process: sends the emails waiting in PostgreSQL
```

## What happens to every API request

1. **Same site.** The origin, a browser header and our own header must match (`server/http/request.ts`).
2. **Size and rate.** Large bodies and too many requests are refused.
3. **Session.** The cookie holds a random token. Redis answers first, PostgreSQL decides.
4. **Known query.** In production only the queries in `src/graphql/operations` run.
5. **Access rule.** Each operation has one: `allow("team.manage", { proof: true })`. Without a rule the app does not start.
6. **Place.** `inWorkspace` checks the organisation, branch, authenticator app and permission, then limits the
   database transaction to exactly those branches.
7. **Service.** Does the work, and records history in the same transaction.

## Three walls around company data

| Wall          | Where                                | If the one before fails                              |
| ------------- | ------------------------------------ | ---------------------------------------------------- |
| Access rule   | `server/graphql/access-rules.ts`     | The request never reaches a service                  |
| Service query | Each service filters by organisation | Only this organisation's rows are asked for          |
| PostgreSQL    | `drizzle/0001_security.sql`          | Row-level security returns nothing from other places |

The app uses two database logins. `keel_app` reads business data and cannot see passwords or sessions.
`keel_auth` handles sign-in and cannot see business data. Neither can change tables or edit history.

## The books

- Only `modules/ledger` writes entries. Journals, documents, payments and stock tell it what happened.
- Money is a whole number of paise everywhere: in the database, the API and the screens.
- PostgreSQL checks each entry when it is saved: it balances in every branch, the day is not closed, and it can
  never change afterwards. A mistake is corrected by an entry that cancels it.
- Income and expenses start at zero each April. Reports work this out, so there is no year-end job to forget.

## Sales, purchases and stock

- **One table for all documents.** Quotes, invoices, orders, bills and notes differ only in what
  `src/shared/trade/document-kinds.ts` says about them. The same service, API and screens serve all eight.
- **The server works out every amount.** The form shows totals with the same shared rules, but sends only quantities
  and rates. Before a document is issued, its GST is worked out once more.
- **An issued invoice never changes.** PostgreSQL refuses it. An issued order or bill changes only as a new revision,
  in one transaction that reverses the old book entry and posts the new one. Its number and vendor stay.
- **Only `modules/stock` changes stock**, and `posting.ts` posts the same value to the books. Goods leave at the
  average cost of their branch, and stock cannot go below zero.
- **The three accounts Receivables, Payables and Inventory belong to the app.** Journals cannot touch them, so they
  always equal the open invoices, the open bills and the goods on the shelves. `checkBooks` in
  `tests/server/trade.ts` proves it after every action.
- **Locks are always taken in the same order**: the approval, the payment, documents by id, stock by item, then the
  numbers. That is why two people can work on the same invoice without waiting for each other in a circle.
- **An operation that accepts one of several rights checks the exact one in the service.** `whereAllowed` keeps a
  list to the branches where the person holds that right.
- **Goods between branches** wait on the "Between branches" account of the sender until the other branch receives
  them. Two GSTINs need a tax invoice, one GSTIN needs only a challan.

## Reports and GST returns

- **One shape for every report.** A report is tables of exact values (`src/shared/reports/report.ts`). The screen, the
  paper and the CSV file each know how to show that shape, so a new report needs only its figures.
- **Reports read the ledger.** Sales and purchases are found through the entries of their documents. Something that is
  cancelled in a later month comes off in that month, as in the books. The tests compare each report with the ledger.
- **`narrowTo` limits a report to the branches of its one right**, in PostgreSQL itself. A report cannot forget it.
- **A GST return belongs to a GSTIN and a month.** Each document gets its month (`tax_period`) when it is issued. A bill
  that comes after its month was filed goes into the next open one.
- **Filing locks the month.** Filing takes a lock for itself that documents share, so nothing slips in while a return is
  being filed. PostgreSQL refuses later changes, whatever the app does.
- **`gstr1.rules.ts` and `gstr3b.rules.ts` hold the tax rules** and use no database. An accountant's correction
  belongs there, with a test.

## Speed with years of data

- **Policies ask who is working once for each query**, with `(select app_org_id())`. Without the brackets PostgreSQL asks
  for every row. A test fails when a new policy forgets it.
- **`ledger_days` holds what moved on each account and day.** PostgreSQL adds to it when an entry is posted. Reports and
  balances read it instead of every line. Within the transaction that posts, it does not show the new entry yet.
- **Search runs in functions with more rights** (`find_documents`, `find_payments`), because behind row-level security
  "contains" cannot use an index. They check the company and the branches themselves.
- **Lists count up to 10,000** and then say "over 10,000".
- **Two heavy reports at once** in each copy of the app. Others wait their turn, without holding a connection.
- `pnpm load` measures all of this. [RELEASE.md](RELEASE.md) has the figures.

## Papers

`src/server/pdf` draws invoices, orders, bills, quotes and notes as PDF, with fonts that have ₹, Tamil and Hindi. The
browser sends what the person chose to `/api/papers/[id]`; the server checks the right, reads everything, and draws only
after the database is free again. Logos and the signature come in through `/api/images`. They are drawn again as a PNG of our
own, kept encrypted, and the signature has a second wall in PostgreSQL (`app.signature`). Issued documents keep the terms
of their day in `documents.terms`.

## Rights, menus and optional details

- **A right is one page and one action,** such as `invoice.approval` or `branch.add` (`src/shared/permissions.ts`).
  A test fails when a box on the role form is asked for nowhere on the server. A role that is switched off gives nothing.
- **The organisation page** holds what no invoice needs (legal name, tax numbers, contact people, directors), units,
  work locations and division types. Units and locations are one table, `places`. An order keeps the address of its
  unit as text.
- **An organisation that is switched off** lets only its owners in.
- **Menus are not rights.** A branch can leave pages out of its menu. What people may do stays with their roles.
- **Optional employee details** (`src/shared/people/extra-fields.ts`) are chosen per company and stored as one
  encrypted value that only opens for its own employee. Only HR and the person see them.

## New companies

- **A sign-up with company details makes only an account and a request** (`organisation_requests`). The organisation
  is made when the platform admin approves it, in the same transaction as the decision and the email.
- **The platform admin is whoever signs in with `OWNER_EMAIL`** and an authenticator app. They see requests, never
  the books. The business database login reads requests only after the app has checked this (`app.platform_admin`).
- **While a request waits, signing in is refused**, after the password or code was right, so nobody learns who asked.
- **An approved organisation goes through `setup`, `tutorial` and `checklist`** (`organisations.stage`). Until
  `done`, `Access` gives nothing outside the pages that setting up takes (`isSetupRight`), also to the owner.
  Each checklist step is worked out from the saved data every time.
- **Setup locks** the name, legal name, PAN, registered address and head office GSTIN. The admin can unlock them.
- **Organisations made from inside the app** by somebody who already owns one open at once.

## Customers, vendors, items and accounts belong to branches

Each has `branch_ids`: the branches that see it, or none for every branch. A record added while working in a branch
belongs to it, one added in the view of all branches to all. PostgreSQL hides the rest (`app_in_view`), and the
services check that a paper, payment or entry only uses what its branch sees. Every journal entry passes that check in
`postEntry`. Goods moved to another branch take their item along.

## Without a server that is always on

On Vercel nothing runs beside the app (`isServerless`). `src/server/background/due-work.ts` then does the work of
`src/jobs`: emails after the answer to each request, time limits of approvals while people use the app, and everything
once a day at `/api/cron`. Limits that count every request are counted in each copy, and not in Redis.

## People, attendance and leave

- **An employee is not a user.** Someone can work here without a sign-in. When a sign-in with the same proved email
  joins the organisation, PostgreSQL connects the two (`link_employees`).
- **Everyone reaches their own record, and nothing else, without any right.** "My work" uses operations that take no
  employee id, so there is nothing to change in a request.
- **A status is never stored.** Probation, notice and left follow from the dates (`employeeStatus`).
- **Attendance is worked out, not stored, while a month is open.** `day.rules.ts` turns check-ins, the shift, holidays,
  leave and approved corrections into one day of two halves. It uses no database. A day begins some hours before the
  shift, so a night shift stays one day.
- **Closing a month stores every day and locks the month.** Each change takes a shared lock of the month and closing
  takes it alone, so a change is either in the closed month or refused. PostgreSQL checks it, not only the app.
- **Attendance starts with the month of the first check-in** (`attendance_first_day`). Before that nobody was absent.
- **Days are counted in halves**, as whole numbers. A leave balance is what was given less the days of all waiting and
  approved requests, so the same day cannot be used twice.
- **Locks are taken in this order**: the approval, the employee, then the month.
- **Private details are for HR and the person.** Address, date of birth and emergency contact are not in lists, reports
  or the history. The history says only that they changed.

## Payroll

- **Three walls around salaries.** A service checks the right, `openPay` then sets "app.pay" for its own transaction,
  and only then does PostgreSQL show any salary row. For all other code the tables look empty.
- **People see their own finished payslips without any right.** Looking at the pay of somebody else is noted in the
  history once a day. The history says that pay was changed, but never holds an amount, PAN or account number.
- **PAN and account number are encrypted.** Only the last four characters are readable. The whole account number leaves
  the server only in the bank file, which needs a fresh proof and is in the history.
- **Nobody changes their own pay**, except an owner.
- **`payslip.rules.ts`, `contributions.rules.ts` and `tax.rules.ts` work out everything** from plain facts, without a
  database. Their tests hold published examples. `pay-inputs.ts` collects the facts for everybody at once.
- **Rates set by law are rows with a first day** (`pay_rules`), never code. A pay run keeps a copy of what it used.
- **A payroll is draft, in approval, then finished.** It needs a month of attendance that is closed, and keeps it closed.
  Before it goes on, it is calculated once more, and refused when anything differs from what was looked at.
- **A finished payroll never changes.** PostgreSQL refuses it. Corrections are arrears or deductions of a later month.
- **Changes to salaries share a lock that a pay run takes alone**, so a change is in the run or is refused.
- **Costs go to the branches a person worked in, by days.** What is owed stays with their present branch.
- **The app never moves money.** It makes the bank file and records the payment afterwards.

## Approvals

The engine in `modules/approvals` knows nothing about journals or bills. A module registers its records with
`registerApprovalSubject` and says what happens when one is approved or stopped. Then it calls
`requestApproval`, which returns false when no rule covers the record.

- The first active rule that fits is used. A request keeps its own copy of the steps.
- Nobody decides their own request, also not through a stand-in, and also not an owner.
- When no rule fits a kind of record, it needs no approval. New organisations start with no rules.
  The exception is one's own leave and attendance: without a rule the manager decides, then someone with the right to
  approve in the branch, then an owner.
- The background process reminds, passes on or sends back requests when their time is over. It never approves.

## Bank matching

- A bank account holds the money of every branch, so statements and matches are only for people whose right covers
  the whole organisation.
- **The running balance is the proof.** Each line's balance is the one before it plus the amount. The reader of the
  file, the service and PostgreSQL (code KL010) all check this, so a line cannot be missing, come twice, be misread
  or belong to another account. That is also how overlapping files are put in the right place.
- **Matching never changes the books.** A match only notes which lines and entries belong together. Its two sides are
  equal, and an entry belongs to one match at most. PostgreSQL checks both when the transaction commits.
- The app suggests, and a person confirms. It suggests only pairs where neither side fits anything else.
- The parts shown always add up: books, less what only the books have, plus what only the bank has, is the bank's
  balance. A match counts from the day of its last part, so the report of an old day does not change later, unless
  somebody matches or takes apart something of those days.

## Choices, and why

- **Opaque session tokens, not JWT.** A sign-out or role change works on the next request.
- **Emails wait in PostgreSQL, not in a Redis queue.** The email is saved with the change that caused it, so
  neither can exist without the other. A Redis queue will be added when heavy work such as payroll needs it.
- **Permissions are read for every request.** It costs two small queries, and nobody keeps a right that was taken away.
- **Invites have no secret link.** They wait for the invited email address, which the person proves with a code.
- **Settings cover the whole organisation**, whichever branch is open in the sidebar.

## Known limits

- The government publishes no description of its GSTR-1 file. Ours follows the layout its offline tool is known to
  write, and has not been opened in that tool yet. The same is true for reading a GSTR-2B file.
- Returns are monthly. Quarterly filing (QRMP), exports, special zones, amendments and online marketplaces are missing.
- Bank statements are read from CSV and similar text files, by the usual names of the columns. No real file of a bank
  was tried yet. Excel files have to be saved as CSV first, and a file without a balance column is refused.
- Paying GST is not posted by itself. It is written as a journal, from the tax accounts to the bank.
- A list export is written into the history by the browser that makes it. A report export is written by the server.
- Closing a month of attendance for 1,000 people takes about 6 seconds, and the attendance report about 1 second for
  each open month. It covers 12 months at most.
- Goods arrive with the bill. There is no separate goods receipt yet, and no sales orders, recurring invoices or
  refunds of advances.
- An advance from a customer for a service can need GST on the day it is received. That comes with the GST returns.
- Reverse charge on a purchase from an unregistered vendor needs a self-invoice on paper, which is not printed yet.
- Values between two GSTINs use the cost of the goods. An accountant has to confirm that this fits.
- The database shows a changed or removed entry of the history, except when the newest ones are removed. The nightly
  email of the server holds a seal that shows that too, as long as the email is kept.
- Files of employees are not looked at by a virus scanner. They are encrypted, and can only be saved, never opened in
  the app. They lie in the database, so backups hold them too. Above some 50 GB they should move to a storage of their own.
- `ENCRYPTION_KEY` cannot be changed yet without setting up authenticator apps and files again.
- Someone can ask for sign-in codes for another person's address and use up that address's hourly limit. The person
  can still sign in with their password.
