# Bizora ERP

Accounting, GST, sales, purchases, stock, people and payroll for Indian businesses with more than one company and
more than one branch. One Next.js application, with PostgreSQL deciding who may see which rows.

**Live demo:** <https://keel-demo-jay.vercel.app>. Accounts on it are approved by hand, so the screenshots below show
what is inside. The wide ones are taken from the live demo, the phone ones from the same app with its sample data.
All names and figures are made up.

![Home: money coming in and going out, and the bank balance week by week](docs/screens/home.jpg)

## Screens

![Sign in with a password, an emailed code or a passkey](docs/screens/sign-in.jpg)

| An invoice                                                                        | A bill, which can be edited                                                 |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| ![Invoice with PDF, send, repeat and e-invoice actions](docs/screens/invoice.jpg) | ![Issued bill with edit, pay, debit note and export](docs/screens/bill.jpg) |

| Editing an issued bill: what may not change is locked                     | Approvals                                                      |
| ------------------------------------------------------------------------- | -------------------------------------------------------------- |
| ![Edit bill form with locked vendor and date](docs/screens/edit-bill.jpg) | ![Approval request with its steps](docs/screens/approvals.jpg) |

| GST return                                                | Profit and loss                                             |
| --------------------------------------------------------- | ----------------------------------------------------------- |
| ![GSTR-1 invoice by invoice](docs/screens/gst-return.jpg) | ![Profit and loss report](docs/screens/profit-and-loss.jpg) |

| Stock                                                 | Payroll                                        |
| ----------------------------------------------------- | ---------------------------------------------- |
| ![Items with stock and value](docs/screens/stock.jpg) | ![Pay runs by month](docs/screens/payroll.jpg) |

**On a phone**

<p>
  <img src="docs/screens/phone-sign-in.jpg" alt="Sign in on a phone" width="240">
  <img src="docs/screens/phone-home.jpg" alt="Home on a phone" width="240">
  <img src="docs/screens/phone-invoices.jpg" alt="Invoices on a phone" width="240">
</p>

## What it does

| Area               | Features                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Companies          | Several organisations for one person, several branches with their own GSTIN, onboarding with admin approval, invites, roles you define, rights that differ by branch                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Sales              | Quotes, sales orders, invoices, repeating invoices, credit notes, receipts, refunds of advances, export invoices, e-invoice file, credit limits, statements by email, PDF with logo, signature and terms, sending by email or WhatsApp, UPI QR code, payment reminders by button or by themselves                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Purchases          | Purchase orders, goods receipts, bills, debit notes, TDS held back from vendors, payments, editing of issued orders and bills, expense claims with a photo or PDF of the bill, reverse charge with self invoice                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Stock              | Items with HSN and GST rates by date, weighted average cost for each branch, transfers between branches, corrections, reorder levels                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Accounting         | Chart of accounts, journals, bank reconciliation, budgets, closing of periods, trial balance                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| GST                | GSTR-1, GSTR-3B, matching of purchases, quarterly filing, a filed month is locked                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| People and payroll | Employees and their papers, attendance, leave, salaries, pay runs, payslips, PF, ESI, professional tax, TDS, bonus, gratuity and leave pay                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Approvals          | Rules by amount, branch, role and department, up to five levels shown on the record itself, a remark for every decision, time limits that pass on or lock, unlocking, stand-ins                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Working together   | Files and comments on every invoice, order and bill, and a history of every change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Chat               | Instant messages between two people and in groups, end-to-end encrypted on the device, without anything to set up. A second device joins with one tap. A PIN is a choice: it locks the chat, or a single one, and brings old messages back. Ticks, typing, online status, reactions, replies, search, profiles with photos. Photos, files, voice notes and cards of bills, all encrypted before they leave the device. Notifications on phone and computer that say who wrote, never what. Unwanted words are stopped on the device, in English, Tamil and Hindi, and a message can be reported to the owner. A status for 24 hours, announcements of the company, and groups that follow its branches and departments. Voice and video calls between two people with screen sharing, encrypted from device to device. Group calls through LiveKit, which passes them on without being able to open them. Meetings with invitations, a reminder ten minutes before, a link for the company and a file for any calendar. The owner can open a chat with an authenticator app and a reason that stays in the history |
| Reports            | More than 30, from profit and loss, balance sheet and cash flow to ageing, stock and payroll registers. CSV and PDF                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Moving in and out  | Import of customers, vendors, items, opening stock and balances, a read-only API with access keys, installable on a phone                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

## Built with

| Part      | Used                                                                      |
| --------- | ------------------------------------------------------------------------- |
| Web       | Next.js 16, React 19, TypeScript, Tailwind CSS 4, shadcn/ui               |
| API       | GraphQL Yoga and Pothos, with only registered queries in production       |
| Data      | PostgreSQL 18 with row-level security, Drizzle ORM, Redis                 |
| Screens   | TanStack Query and Table, React Hook Form, Zod, Recharts                  |
| Documents | React PDF, Nodemailer                                                     |
| Quality   | Vitest, Playwright, ESLint, Prettier, GitHub Actions                      |
| Hosting   | Vercel, Neon and Upstash for the demo, or one Linux server (see `infra/`) |

## How it fits together

```mermaid
flowchart LR
  B[Browser] --> P[Next.js pages]
  B --> G[GraphQL API]
  G --> R[Access rule]
  R --> S[Service]
  S --> DB[(PostgreSQL\nrow-level security)]
  G --> C[(Redis\nsessions, codes, limits)]
  J[Background jobs] --> DB
  J --> M[Email]
```

Only the ledger module writes to the books, and only the stock module changes stock. Money is a whole number of
paise everywhere. More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Security

- **Three walls around company data:** an access rule on every operation (the app does not start without one), a
  query that filters by organisation, and row-level security in PostgreSQL.
- **Two database logins.** The one that reads business data cannot see passwords or sessions, and neither can change
  posted entries or history.
- **Sign-in** by password with an authenticator app, by a code sent by email, or with a passkey. The session is a
  random token of which only a hash is kept, so it can be ended at once.
- **Sensitive actions ask again** for the password or app code.
- **Passwords** are hashed with Argon2, and the last five cannot be used again.
- **Encrypted at rest:** authenticator secrets, uploaded files, and bank and tax details.
- **History** of every action, with old and new values.
- A content security policy with a new nonce for each page, checks of where a request comes from, and rate limits.

What a tester should try is in [docs/SECURITY.md](docs/SECURITY.md).

## Run it

You need Node.js 24 or newer and pnpm. PostgreSQL comes with the packages.

```powershell
pnpm install
```

```powershell
pnpm dev
```

Open <http://localhost:3000>. The first start takes about a minute, because it creates the database.

- **Sample sign-ins** are at the top of [scripts/seed.ts](scripts/seed.ts).
- **Emails are not sent.** They appear in the terminal and in `.local/mail`, with their codes.
- **To begin again with fresh sample data**, stop the app and delete the `.local` folder.

## Tests

| What                                  | Count | Command             |
| ------------------------------------- | ----- | ------------------- |
| Unit, database and security tests     | 998   | `pnpm test`         |
| Flows in a browser, desktop and phone | 75    | `pnpm test:browser` |

The database and security tests run on a real PostgreSQL and attack roles, branches and companies. GitHub also
searches for leaked secrets and unsafe packages, and tries the whole server setup on a new Ubuntu.

| Other commands      | Do                                                                 |
| ------------------- | ------------------------------------------------------------------ |
| `pnpm lint`         | Code rules and architecture rules                                  |
| `pnpm typecheck`    | Types                                                              |
| `pnpm api:generate` | Run after changing the API or a file in `src/graphql/operations`   |
| `pnpm db:generate`  | Run after changing `src/server/db/schema.ts`, to write a migration |
| `pnpm load`         | Speed with two years of data. Run `pnpm build` first               |
| `pnpm check:data`   | Proves that a database is whole, for example after a restore       |

## Read next

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how it fits together, and how it is protected
- [docs/ADDING-A-MODULE.md](docs/ADDING-A-MODULE.md): step by step
- [docs/RELEASE.md](docs/RELEASE.md): from this folder to a running server
- [docs/ORACLE.md](docs/ORACLE.md): step by step onto a free server
- [docs/SECURITY.md](docs/SECURITY.md): for whoever tests the security
- [.env.example](.env.example): settings for a real server

## License

[PolyForm Noncommercial 1.0.0](LICENSE). **Noncommercial purposes only.** You may read, use, copy, change and share
the code for noncommercial purposes, keeping the license and the copyright line. Using it for business or to earn
money is not allowed without written permission.

The fonts in `src/server/pdf/fonts` and the libraries named in `package.json` keep their own licenses.
