import type { DocumentValues } from "../../shared/trade/document.schema"
import { sql } from "drizzle-orm"
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core"
import { LEAVING } from "../../shared/accounting/asset.schema"
import { METHODS } from "../../shared/accounting/depreciation"
import { ALL_TDS_KINDS } from "../../shared/tds"
import type { BatchPart } from "../../shared/trade/batch"
import { PAY_MODES } from "../../shared/trade/counter"
import { DEDUCTIONS } from "../../shared/trade/deduction"
import type { ExtraCostPart } from "../../shared/trade/extra-cost"
import { ALL_DOCUMENT_KINDS } from "../../shared/trade/document-kinds"
import { EVERY } from "../../shared/trade/recurring"
import { EXPENSE_STATUSES } from "../../shared/trade/expense.schema"
import type { ExtraKind } from "@/shared/payroll/extras"
import { FILE_KINDS, FILE_TYPES } from "../../shared/people/files"
import {
  REQUEST_STATUSES,
  type CompanyValues,
} from "../../shared/onboarding/company.schema"
import { STAGES } from "../../shared/onboarding/setup.schema"
import { PLACE_KINDS } from "../../shared/organisation/profile.schema"
import { REPORT_REASONS } from "../../shared/chat/reports"
import type { Address, OrganisationProfile } from "@/shared/organisation/profile.schema"
import { IMAGE_KINDS } from "../../shared/documents/branding"
import type {
  PaperSettings,
  PaymentDetails,
} from "@/shared/documents/document-settings.schema"
import type { MonthRules, PayRuleValues } from "@/shared/payroll/rules.schema"
import { AVAILABILITIES, type ChatNote } from "../../shared/chat/chat.schema"
import type { ApprovalCondition, ApprovalStep } from "@/shared/approvals/approval.schema"

/**
 * Tables only. Who may read and change them is set in drizzle/0001_security.sql.
 * Links between company tables always include org_id, so a row can never point
 * to another organisation's row.
 */

const bytes = customType<{ data: Buffer }>({ dataType: () => "bytea" })
const id = () =>
  uuid("id")
    .primaryKey()
    .default(sql`uuidv7()`)
const moment = (name: string) => timestamp(name, { withTimezone: true, mode: "date" })
const createdAt = () => moment("created_at").notNull().defaultNow()

// ---------- Identity ----------

export const users = pgTable(
  "users",
  {
    id: id(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    passwordHash: text("password_hash").notNull(),
    /** Encrypted. Set while setting up, used only once mfaEnabledAt is filled. */
    mfaSecret: bytes("mfa_secret"),
    mfaEnabledAt: moment("mfa_enabled_at"),
    /** The last 30-second step used, so a code cannot be used twice. */
    mfaLastStep: bigint("mfa_last_step", { mode: "number" }).notNull().default(0),
    /** A login that strangers share. See modules/access/demo.ts. */
    demo: boolean("demo").notNull().default(false),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("users_email_unique").on(table.email),
    check("users_email_lowercase", sql`${table.email} = lower(${table.email})`),
  ]
)

export const recoveryCodes = pgTable(
  "recovery_codes",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: bytes("code_hash").notNull(),
    usedAt: moment("used_at"),
  },
  (table) => [unique("recovery_codes_user_code").on(table.userId, table.codeHash)]
)

export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    tokenHash: bytes("token_hash").notNull().unique(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    lastSeenAt: moment("last_seen_at").notNull().defaultNow(),
    expiresAt: moment("expires_at").notNull(),
    /** When the authenticator app was last used in this session. */
    mfaAt: moment("mfa_at"),
    /** When the user last proved who they are. Sensitive actions need this to be recent. */
    provedAt: moment("proved_at").notNull().defaultNow(),
    revokedAt: moment("revoked_at"),
    ip: text("ip"),
    userAgent: text("user_agent"),
  },
  (table) => [index("sessions_user").on(table.userId, table.createdAt)]
)

/** A way of signing in that lives on the person's device, checked by its fingerprint or PIN. */
export const passkeys = pgTable(
  "passkeys",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    credentialId: text("credential_id").notNull().unique(),
    publicKey: bytes("public_key").notNull(),
    counter: bigint("counter", { mode: "number" }).notNull(),
    transports: jsonb("transports").$type<string[]>().notNull(),
    name: text("name").notNull(),
    createdAt: createdAt(),
    lastUsedAt: moment("last_used_at"),
  },
  (table) => [index("passkeys_user").on(table.userId)]
)

/** Passwords a person had before, as hashes, so that none of the last ones is taken again. */
export const passwordHistory = pgTable(
  "password_history",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    passwordHash: text("password_hash").notNull(),
    createdAt: createdAt(),
  },
  (table) => [index("password_history_user").on(table.userId, table.id)]
)

/** Sign-ins, password and MFA changes. Belongs to a person, not an organisation. */
export const securityEvents = pgTable(
  "security_events",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    at: moment("at").notNull().defaultNow(),
    ip: text("ip"),
    userAgent: text("user_agent"),
  },
  (table) => [index("security_events_user").on(table.userId, table.id)]
)

// ---------- Organisations ----------

export const organisations = pgTable("organisations", {
  id: id(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  trade: text("trade").notNull().default(""),
  /** everyone, sensitive (owners and roles marked for MFA) or optional. */
  mfaPolicy: text("mfa_policy", { enum: ["everyone", "sensitive", "optional"] })
    .notNull()
    .default("sensitive"),
  /** Address, tax numbers, contacts and directors. Empty until somebody fills it in. */
  profile: jsonb("profile")
    .$type<Partial<OrganisationProfile>>()
    .notNull()
    .default(sql`'{}'::jsonb`),
  /** Kinds of divisions that units can have, such as "Production". */
  divisionTypes: jsonb("division_types")
    .$type<string[]>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  /** Which optional details are asked for about employees. */
  employeeFields: jsonb("employee_fields")
    .$type<string[]>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  /** When the company last chose its employee fields, also if it chose none. */
  employeeFieldsChosenAt: moment("employee_fields_chosen_at"),
  /** A new company goes through its setup before the rest of the app opens. */
  stage: text("stage", { enum: STAGES }).notNull().default("done"),
  /** Since then only the platform admin can open the locked details again. */
  setupLockedAt: moment("setup_locked_at"),
  /** Switched off. Only its owners can still go in. */
  closedAt: moment("closed_at"),
  /** Books are closed up to and including this day. */
  closedThrough: date("closed_through", { mode: "string" }),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => users.id),
  createdAt: createdAt(),
})

const orgId = () =>
  uuid("org_id")
    .notNull()
    .references(() => organisations.id)

export const branches = pgTable(
  "branches",
  {
    id: id(),
    orgId: orgId(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    /** Short code used in document numbers, such as CHN. */
    code: text("code").notNull(),
    headOffice: boolean("head_office").notNull().default(false),
    stateCode: text("state_code").notNull(),
    gstin: text("gstin"),
    /** Printed on invoices. */
    address: text("address").notNull().default(""),
    phone: text("phone").notNull().default(""),
    /** Whom to ask for there. */
    contact: text("contact").notNull().default(""),
    /** How the numbers of this branch begin. Empty for the branch code. */
    invoicePrefix: text("invoice_prefix").notNull().default(""),
    poPrefix: text("po_prefix").notNull().default(""),
    billPrefix: text("bill_prefix").notNull().default(""),
    /** Pages left out of the menu in this branch. Rights stay with the roles. */
    hiddenMenus: jsonb("hidden_menus")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    closedAt: moment("closed_at"),
    createdAt: createdAt(),
  },
  (table) => [
    unique("branches_org_id").on(table.orgId, table.id),
    unique("branches_org_slug").on(table.orgId, table.slug),
    unique("branches_org_code").on(table.orgId, table.code),
    uniqueIndex("branches_one_head_office")
      .on(table.orgId)
      .where(sql`${table.headOffice}`),
  ]
)

/** Units and work locations. They have an address, but no books of their own. */
export const places = pgTable(
  "places",
  {
    id: id(),
    orgId: orgId(),
    kind: text("kind", { enum: PLACE_KINDS }).notNull(),
    branchId: uuid("branch_id"),
    name: text("name").notNull(),
    division: text("division").notNull().default(""),
    phone: text("phone").notNull().default(""),
    email: text("email").notNull().default(""),
    address: jsonb("address").$type<Address>().notNull(),
    closedAt: moment("closed_at"),
    createdAt: createdAt(),
  },
  (table) => [
    unique("places_org_id").on(table.orgId, table.id),
    unique("places_name").on(table.orgId, table.kind, table.name),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
  ]
)

/** What a request says about the company, apart from what has a column of its own. */
export type RequestDetails = Omit<CompanyValues, "name" | "profit">

/** A company that asks to use the app. The organisation is made only when it is approved. */
export const organisationRequests = pgTable(
  "organisation_requests",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    status: text("status", { enum: REQUEST_STATUSES }).notNull().default("pending"),
    /** Copied here, so that the admin's list needs nothing about the person's account. */
    contactName: text("contact_name").notNull(),
    email: text("email").notNull(),
    company: text("company").notNull(),
    details: jsonb("details").$type<RequestDetails>().notNull(),
    /** Yearly profit, encrypted. Only the platform admin reads it. */
    profit: bytes("profit"),
    /** Why it was rejected. */
    reason: text("reason").notNull().default(""),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: moment("decided_at"),
    orgId: uuid("org_id").references(() => organisations.id),
    createdAt: createdAt(),
  },
  (table) => [
    // Sent twice, or from two tabs, it is still one request.
    uniqueIndex("organisation_requests_waiting")
      .on(table.userId)
      .where(sql`${table.status} = 'pending'`),
    index("organisation_requests_list").on(table.status, table.createdAt, table.id),
    index("organisation_requests_person").on(table.userId, table.createdAt),
  ]
)

export const memberships = pgTable(
  "memberships",
  {
    orgId: orgId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    /** Owners have every permission in every branch. */
    isOwner: boolean("is_owner").notNull().default(false),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.userId] }),
    index("memberships_user").on(table.userId),
  ]
)

export const roles = pgTable(
  "roles",
  {
    id: id(),
    orgId: orgId(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    requiresMfa: boolean("requires_mfa").notNull().default(false),
    /** The page people see first, such as "/sales/invoices". Empty for Home. */
    startPage: text("start_page").notNull().default(""),
    /** Switched off. People keep the role, but it gives them nothing until it is on again. */
    closedAt: moment("closed_at"),
    createdAt: createdAt(),
  },
  (table) => [
    unique("roles_org_id").on(table.orgId, table.id),
    unique("roles_org_name").on(table.orgId, table.name),
  ]
)

export const rolePermissions = pgTable(
  "role_permissions",
  {
    orgId: uuid("org_id").notNull(),
    roleId: uuid("role_id").notNull(),
    permission: text("permission").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.roleId, table.permission] }),
    foreignKey({
      columns: [table.orgId, table.roleId],
      foreignColumns: [roles.orgId, roles.id],
    }).onDelete("cascade"),
  ]
)

/** A person's role in one branch, or in every branch when branchId is empty. */
export const roleAssignments = pgTable(
  "role_assignments",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    userId: uuid("user_id").notNull(),
    roleId: uuid("role_id").notNull(),
    branchId: uuid("branch_id"),
    createdAt: createdAt(),
  },
  (table) => [
    unique("role_assignments_once")
      .on(table.orgId, table.userId, table.roleId, table.branchId)
      .nullsNotDistinct(),
    index("role_assignments_user").on(table.userId),
    index("role_assignments_role").on(table.orgId, table.roleId),
    foreignKey({
      columns: [table.orgId, table.userId],
      foreignColumns: [memberships.orgId, memberships.userId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.orgId, table.roleId],
      foreignColumns: [roles.orgId, roles.id],
    }),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
  ]
)

export const invites = pgTable(
  "invites",
  {
    id: id(),
    orgId: orgId(),
    email: text("email").notNull(),
    roleId: uuid("role_id").notNull(),
    branchId: uuid("branch_id"),
    invitedBy: uuid("invited_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    expiresAt: moment("expires_at").notNull(),
    acceptedAt: moment("accepted_at"),
    cancelledAt: moment("cancelled_at"),
  },
  (table) => [
    index("invites_email").on(table.email),
    uniqueIndex("invites_one_open")
      .on(table.orgId, table.email)
      .where(sql`${table.acceptedAt} is null and ${table.cancelledAt} is null`),
    foreignKey({
      columns: [table.orgId, table.roleId],
      foreignColumns: [roles.orgId, roles.id],
    }),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    check("invites_email_lowercase", sql`${table.email} = lower(${table.email})`),
  ]
)

// ---------- Papers ----------

/** Logos and the signature. The contents are encrypted, and always a PNG that we made ourselves. */
export const organisationImages = pgTable(
  "organisation_images",
  {
    orgId: orgId(),
    kind: text("kind", { enum: IMAGE_KINDS }).notNull(),
    version: uuid("version")
      .notNull()
      .default(sql`uuidv7()`),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    sealed: bytes("sealed").notNull(),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.kind] })]
)

/** What is printed on every paper of a company. */
export const documentSettings = pgTable("document_settings", {
  orgId: uuid("org_id")
    .primaryKey()
    .references(() => organisations.id),
  paper: jsonb("paper").$type<PaperSettings>().notNull(),
  payment: jsonb("payment").$type<PaymentDetails>().notNull(),
})

// ---------- Control ----------

export type HistoryChange = { field: string; before: string | null; after: string | null }

/** Add-only. A trigger numbers each row and links it to the one before by hash. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    orgId: orgId(),
    seq: bigint("seq", { mode: "number" }).notNull().default(0),
    at: moment("at").notNull().defaultNow(),
    branchId: uuid("branch_id"),
    /** Empty when the system did it, such as a request running out of time. */
    actorId: uuid("actor_id"),
    actorName: text("actor_name").notNull(),
    actorRole: text("actor_role").notNull(),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id"),
    entityLabel: text("entity_label").notNull(),
    changes: jsonb("changes").$type<HistoryChange[]>().notNull().default([]),
    ip: text("ip"),
    userAgent: text("user_agent"),
    previousHash: bytes("previous_hash")
      .notNull()
      .default(sql`''::bytea`),
    hash: bytes("hash")
      .notNull()
      .default(sql`''::bytea`),
  },
  (table) => [
    unique("audit_log_org_seq").on(table.orgId, table.seq),
    index("audit_log_entity").on(
      table.orgId,
      table.entityType,
      table.entityId,
      table.seq
    ),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
  ]
)

/** Emails waiting to be sent. Saved with the action that caused them, so neither is lost. */
export const emailOutbox = pgTable(
  "email_outbox",
  {
    id: id(),
    kind: text("kind").notNull(),
    /** Encrypted address and contents. Cleared once the email is sent or given up. */
    payload: bytes("payload"),
    status: text("status", { enum: ["waiting", "sent", "skipped", "failed"] })
      .notNull()
      .default("waiting"),
    attempts: smallint("attempts").notNull().default(0),
    nextAttemptAt: moment("next_attempt_at").notNull().defaultNow(),
    expiresAt: moment("expires_at"),
    finishedAt: moment("finished_at"),
    lastError: text("last_error"),
    createdAt: createdAt(),
  },
  (table) => [
    index("email_outbox_waiting")
      .on(table.nextAttemptAt)
      .where(sql`${table.status} = 'waiting'`),
  ]
)

// ---------- Accounting ----------

/** Whole paise, so every total is exact. */
const paise = (name: string) => bigint(name, { mode: "number" })

export const ACCOUNT_TYPES = [
  "asset",
  "liability",
  "equity",
  "income",
  "expense",
] as const
export type AccountType = (typeof ACCOUNT_TYPES)[number]

/** The chart of accounts, shared by every branch. */
export const CASH_FLOWS = ["operating", "investing", "financing"] as const
export type CashFlow = (typeof CASH_FLOWS)[number]

export const accounts = pgTable(
  "accounts",
  {
    id: id(),
    orgId: orgId(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    type: text("type", { enum: ACCOUNT_TYPES }).notNull(),
    description: text("description").notNull().default(""),
    /** Accounts the app itself posts to, such as "receivables". They cannot be closed. */
    systemKey: text("system_key"),
    /** A bank or cash account, which payments can come from and go to. */
    holdsMoney: boolean("holds_money").notNull().default(false),
    /** Where money that moves against this account shows in the cash flow. */
    cashFlow: text("cash_flow", { enum: CASH_FLOWS }).notNull().default("operating"),
    closedAt: moment("closed_at"),
    /** The branches that see it. Empty (null) for every branch. */
    branchIds: uuid("branch_ids").array(),
    createdAt: createdAt(),
  },
  (table) => [
    unique("accounts_org_id").on(table.orgId, table.id),
    unique("accounts_org_code").on(table.orgId, table.code),
    unique("accounts_org_system_key").on(table.orgId, table.systemKey),
  ]
)

/** The next number of each series, such as journals of one branch in one financial year. */
export const numberSeries = pgTable(
  "number_series",
  {
    orgId: uuid("org_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    series: text("series").notNull(),
    financialYear: text("financial_year").notNull(),
    lastNumber: integer("last_number").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.branchId, table.series, table.financialYear] }),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
  ]
)

/**
 * Posted entries. Add-only: a mistake is corrected by an entry that reverses it.
 * PostgreSQL checks that each one balances, in every branch it touches.
 */
export const journalEntries = pgTable(
  "journal_entries",
  {
    id: id(),
    orgId: orgId(),
    branchId: uuid("branch_id").notNull(),
    number: text("number").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    memo: text("memo").notNull(),
    /** What caused it, such as "journal", and that record's id. */
    sourceType: text("source_type").notNull(),
    sourceId: uuid("source_id").notNull(),
    /** Which version of an edited bill this is. 0 for everything that was never edited. */
    revision: integer("revision").notNull().default(0),
    /** The entry this one cancels out. */
    reversesId: uuid("reverses_id"),
    postedBy: uuid("posted_by").notNull(),
    postedAt: moment("posted_at").notNull().defaultNow(),
    /** Set by the database. Lines can be added only in the transaction that made the entry. */
    transactionId: text("transaction_id").notNull().default(""),
  },
  (table) => [
    unique("journal_entries_org_id").on(table.orgId, table.id),
    index("journal_entries_day").on(table.orgId, table.date, table.id),
    unique("journal_entries_org_number").on(table.orgId, table.number),
    unique("journal_entries_reversed_once").on(table.orgId, table.reversesId),
    unique("journal_entries_source_once").on(
      table.orgId,
      table.sourceType,
      table.sourceId,
      table.revision
    ),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.reversesId],
      foreignColumns: [table.orgId, table.id],
    }),
  ]
)

export const journalLines = pgTable(
  "journal_lines",
  {
    orgId: uuid("org_id").notNull(),
    entryId: uuid("entry_id").notNull(),
    lineNumber: smallint("line_number").notNull(),
    branchId: uuid("branch_id").notNull(),
    accountId: uuid("account_id").notNull(),
    /** Copied from the entry by the database, so reports need no join. */
    date: date("date", { mode: "string" }).notNull().default("1900-01-01"),
    debit: paise("debit").notNull().default(0),
    credit: paise("credit").notNull().default(0),
    note: text("note").notNull().default(""),
  },
  (table) => [
    primaryKey({ columns: [table.entryId, table.lineNumber] }),
    index("journal_lines_account").on(table.orgId, table.accountId, table.date),
    index("journal_lines_branch").on(table.orgId, table.branchId, table.date),
    check(
      "journal_lines_one_side",
      sql`(${table.debit} > 0 and ${table.credit} = 0) or (${table.credit} > 0 and ${table.debit} = 0)`
    ),
    foreignKey({
      columns: [table.orgId, table.entryId],
      foreignColumns: [journalEntries.orgId, journalEntries.id],
    }),
    foreignKey({
      columns: [table.orgId, table.accountId],
      foreignColumns: [accounts.orgId, accounts.id],
    }),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
  ]
)

export const JOURNAL_STATUSES = ["draft", "approval", "posted", "discarded"] as const
export type JournalStatus = (typeof JOURNAL_STATUSES)[number]
export type JournalLine = {
  accountId: string
  debit: number
  credit: number
  note: string
}

/** Journals people write. They can change until they are sent, and reach the ledger once approved. */
/**
 * What moved on each account and day, so that reports need not add up every line again. Kept by
 * the database when an entry is posted. Only readable for the app.
 */
export const ledgerDays = pgTable(
  "ledger_days",
  {
    orgId: uuid("org_id").notNull(),
    accountId: uuid("account_id").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    branchId: uuid("branch_id").notNull(),
    debit: paise("debit").notNull(),
    credit: paise("credit").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.accountId, table.date, table.branchId] }),
    foreignKey({
      columns: [table.orgId, table.accountId],
      foreignColumns: [accounts.orgId, accounts.id],
    }),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
  ]
)

export const journals = pgTable(
  "journals",
  {
    id: id(),
    orgId: orgId(),
    branchId: uuid("branch_id").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    memo: text("memo").notNull(),
    lines: jsonb("lines").$type<JournalLine[]>().notNull(),
    /** Total of the debits. */
    amount: paise("amount").notNull(),
    status: text("status", { enum: JOURNAL_STATUSES }).notNull().default("draft"),
    /** Goes up with every change, so an approval counts only for what was seen. */
    version: integer("version").notNull().default(1),
    /** Set on a journal made to reverse a posted entry. Its lines cannot be changed. */
    reversesEntryId: uuid("reverses_entry_id"),
    entryId: uuid("entry_id"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    unique("journals_org_id").on(table.orgId, table.id),
    index("journals_list").on(table.orgId, table.date, table.id),
    uniqueIndex("journals_one_reversal")
      .on(table.orgId, table.reversesEntryId)
      .where(
        sql`${table.reversesEntryId} is not null and ${table.status} <> 'discarded'`
      ),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.entryId],
      foreignColumns: [journalEntries.orgId, journalEntries.id],
    }),
    foreignKey({
      columns: [table.orgId, table.reversesEntryId],
      foreignColumns: [journalEntries.orgId, journalEntries.id],
    }),
  ]
)

/** Requests to close the books up to a day, or to open them again. */
export const closings = pgTable(
  "closings",
  {
    id: id(),
    orgId: orgId(),
    kind: text("kind", { enum: ["close", "reopen"] }).notNull(),
    /** The last closed day after this change. Empty when everything is opened. */
    through: date("through", { mode: "string" }),
    /** The last closed day when this was asked. It must still be the same when it happens. */
    previous: date("previous", { mode: "string" }),
    reason: text("reason").notNull().default(""),
    status: text("status", { enum: ["approval", "done", "stopped"] }).notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    index("closings_list").on(table.orgId, table.id),
    uniqueIndex("closings_one_waiting")
      .on(table.orgId)
      .where(sql`${table.status} = 'approval'`),
  ]
)

// ---------- Approvals ----------

/** Rules an admin builds. The first active rule that fits a request is used. */
export const approvalRules = pgTable(
  "approval_rules",
  {
    id: id(),
    orgId: orgId(),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    position: integer("position").notNull(),
    conditions: jsonb("conditions").$type<ApprovalCondition[]>().notNull(),
    steps: jsonb("steps").$type<ApprovalStep[]>().notNull(),
    active: boolean("active").notNull().default(true),
    deletedAt: moment("deleted_at"),
    createdAt: createdAt(),
  },
  (table) => [index("approval_rules_order").on(table.orgId, table.kind, table.position)]
)

export const APPROVAL_STATUSES = [
  "waiting",
  "approved",
  "rejected",
  "withdrawn",
  "expired",
] as const
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number]

export const approvalRequests = pgTable(
  "approval_requests",
  {
    id: id(),
    orgId: orgId(),
    /** Empty when it concerns the whole organisation. */
    branchId: uuid("branch_id"),
    kind: text("kind").notNull(),
    subjectId: uuid("subject_id").notNull(),
    subjectVersion: integer("subject_version").notNull(),
    title: text("title").notNull(),
    amount: paise("amount"),
    ruleName: text("rule_name").notNull(),
    /** Copied from the rule, so changing the rule does not affect requests already running. */
    steps: jsonb("steps").$type<ApprovalStep[]>().notNull(),
    currentStep: smallint("current_step").notNull().default(0),
    status: text("status", { enum: APPROVAL_STATUSES }).notNull().default("waiting"),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => users.id),
    requestedAt: moment("requested_at").notNull().defaultNow(),
    stepStartedAt: moment("step_started_at").notNull().defaultNow(),
    /** When the current step runs out of time. Empty when it has no limit, or no longer. */
    dueAt: moment("due_at"),
    remindAt: moment("remind_at"),
    /** The time ran out and the rule says to wait. Only unlocking goes on from here. */
    lockedAt: moment("locked_at"),
    finishedAt: moment("finished_at"),
  },
  (table) => [
    unique("approval_requests_org_id").on(table.orgId, table.id),
    uniqueIndex("approval_requests_one_waiting")
      .on(table.orgId, table.kind, table.subjectId)
      .where(sql`${table.status} = 'waiting'`),
    index("approval_requests_list").on(table.orgId, table.status, table.id),
    index("approval_requests_due")
      .on(table.dueAt)
      .where(sql`${table.status} = 'waiting'`),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
  ]
)

/** One person asked to decide one step. */
export const approvalTasks = pgTable(
  "approval_tasks",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    requestId: uuid("request_id").notNull(),
    step: smallint("step").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    /** Added because the step ran out of time. This person alone can then decide it. */
    escalated: boolean("escalated").notNull().default(false),
    decision: text("decision", { enum: ["approved", "rejected"] }),
    /** Different from userId when someone decided while standing in. */
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: moment("decided_at"),
    comment: text("comment").notNull().default(""),
  },
  (table) => [
    unique("approval_tasks_once").on(table.requestId, table.step, table.userId),
    index("approval_tasks_waiting")
      .on(table.orgId, table.userId)
      .where(sql`${table.decision} is null`),
    foreignKey({
      columns: [table.orgId, table.requestId],
      foreignColumns: [approvalRequests.orgId, approvalRequests.id],
    }),
  ]
)

/** One person deciding for another during leave. */
export const standIns = pgTable(
  "stand_ins",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    userId: uuid("user_id").notNull(),
    standInId: uuid("stand_in_id").notNull(),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    endsOn: date("ends_on", { mode: "string" }).notNull(),
    cancelledAt: moment("cancelled_at"),
    createdAt: createdAt(),
  },
  (table) => [
    index("stand_ins_active").on(table.orgId, table.standInId, table.endsOn),
    check("stand_ins_not_self", sql`${table.userId} <> ${table.standInId}`),
    check("stand_ins_dates", sql`${table.startsOn} <= ${table.endsOn}`),
    foreignKey({
      columns: [table.orgId, table.userId],
      foreignColumns: [memberships.orgId, memberships.userId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.orgId, table.standInId],
      foreignColumns: [memberships.orgId, memberships.userId],
    }).onDelete("cascade"),
  ]
)

// ---------- Trade ----------

/** Quantities are whole thousandths, so 12.375 metres is 12375. */
const thousandths = (name: string) => bigint(name, { mode: "number" })
/** Rates and discounts in hundredths of a percent: 1800 is 18%. */
const basisPoints = (name: string) => integer(name)

/** Customers and vendors, shared by every branch. One business can be both. */
/** Rates for some customers, such as wholesale: a share of the normal rate, or one of its own. */
export const priceLists = pgTable(
  "price_lists",
  {
    id: id(),
    orgId: orgId(),
    name: text("name").notNull(),
    /** In hundredths of a percent: -1000 is 10% below the normal rate. */
    change: integer("change").notNull().default(0),
    closedAt: moment("closed_at"),
    createdAt: createdAt(),
  },
  (table) => [
    unique("price_lists_org_id").on(table.orgId, table.id),
    uniqueIndex("price_lists_name").on(table.orgId, sql`lower(${table.name})`),
    check("price_lists_change", sql`${table.change} between -10000 and 10000`),
  ]
)

export const contacts = pgTable(
  "contacts",
  {
    id: id(),
    orgId: orgId(),
    name: text("name").notNull(),
    isCustomer: boolean("is_customer").notNull(),
    isVendor: boolean("is_vendor").notNull(),
    /** Empty for people and businesses that are not registered for GST. */
    gstin: text("gstin"),
    stateCode: text("state_code").notNull(),
    address: text("address").notNull().default(""),
    email: text("email").notNull().default(""),
    phone: text("phone").notNull().default(""),
    termsDays: smallint("terms_days").notNull().default(30),
    /** The most that a customer may owe, over all branches. Empty for no limit. */
    creditLimit: bigint("credit_limit", { mode: "number" }),
    /** Encrypted. Only for vendors without a GSTIN, which would hold it. */
    pan: bytes("pan"),
    /** What is usually held back from a vendor as tax. Each bill can say otherwise. */
    tdsKind: text("tds_kind", { enum: ALL_TDS_KINDS }),
    /** Only for customers. Empty for the normal rates. */
    priceListId: uuid("price_list_id"),
    /** Stands for everybody at the counter who gives no name. */
    isWalkIn: boolean("is_walk_in").notNull().default(false),
    closedAt: moment("closed_at"),
    /** The branches that see it. Empty (null) for every branch. */
    branchIds: uuid("branch_ids").array(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("contacts_walk_in")
      .on(table.orgId)
      .where(sql`${table.isWalkIn}`),
    unique("contacts_org_id").on(table.orgId, table.id),
    // Two branches may each have the same business, so the service keeps them apart.
    index("contacts_gstin")
      .on(table.orgId, table.gstin)
      .where(sql`${table.gstin} is not null`),
    index("contacts_name").on(table.orgId, table.name, table.id),
    check("contacts_role", sql`${table.isCustomer} or ${table.isVendor}`),
    check("contacts_credit_limit", sql`${table.creditLimit} >= 0`),
    foreignKey({
      columns: [table.orgId, table.priceListId],
      foreignColumns: [priceLists.orgId, priceLists.id],
    }),
  ]
)

export const items = pgTable(
  "items",
  {
    id: id(),
    orgId: orgId(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    kind: text("kind", { enum: ["goods", "service"] }).notNull(),
    unit: text("unit").notNull(),
    /** A bigger unit it also comes in, such as a box, and how many of the other are in it. */
    packUnit: text("pack_unit").notNull().default(""),
    packSize: thousandths("pack_size"),
    /** HSN for goods, SAC for services. */
    hsn: text("hsn").notNull(),
    /** What a scanner reads. Empty for none. */
    barcode: text("barcode").notNull().default(""),
    saleRate: paise("sale_rate").notNull().default(0),
    purchaseRate: paise("purchase_rate").notNull().default(0),
    /** Counts quantity and value in each branch. Cannot change once the item has moved. */
    tracksStock: boolean("tracks_stock").notNull(),
    /** Goods come in with a batch number, and leave by what expires first. */
    tracksBatches: boolean("tracks_batches").notNull().default(false),
    reorderLevel: thousandths("reorder_level").notNull().default(0),
    closedAt: moment("closed_at"),
    /** The branches that see it. Empty (null) for every branch. */
    branchIds: uuid("branch_ids").array(),
    createdAt: createdAt(),
  },
  (table) => [
    unique("items_org_id").on(table.orgId, table.id),
    index("items_org_code").on(table.orgId, table.code),
    index("items_name").on(table.orgId, table.name, table.id),
    index("items_barcode")
      .on(table.orgId, table.barcode)
      .where(sql`${table.barcode} <> ''`),
  ]
)

/** The GST rate of an item from a day on. A new law adds a row, and old documents keep their rate. */
export const priceListRates = pgTable(
  "price_list_rates",
  {
    orgId: orgId(),
    priceListId: uuid("price_list_id").notNull(),
    itemId: uuid("item_id").notNull(),
    rate: paise("rate").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.priceListId, table.itemId] }),
    check("price_list_rates_rate", sql`${table.rate} >= 0`),
    foreignKey({
      columns: [table.orgId, table.priceListId],
      foreignColumns: [priceLists.orgId, priceLists.id],
    }),
    foreignKey({
      columns: [table.orgId, table.itemId],
      foreignColumns: [items.orgId, items.id],
    }),
  ]
)

export const itemGstRates = pgTable(
  "item_gst_rates",
  {
    orgId: uuid("org_id").notNull(),
    itemId: uuid("item_id").notNull(),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    rate: basisPoints("rate").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.itemId, table.startsOn] }),
    foreignKey({
      columns: [table.orgId, table.itemId],
      foreignColumns: [items.orgId, items.id],
    }),
  ]
)

export const DOCUMENT_STATUSES = [
  "draft",
  "approval",
  "open",
  "closed",
  "cancelled",
  "discarded",
] as const
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number]

/** Name, GSTIN and address as they were on the day, so an old invoice never changes. */
export type PartyCopy = {
  name: string
  gstin: string | null
  address: string
  stateCode: string
}

/** Quotes, invoices, credit notes, purchase orders, bills and debit notes. */
export type PendingChange = {
  values: DocumentValues
  /** What could be changed when it was asked for. */
  level: string
  total: number
  lines: { label: string; value: string }[]
}

export const documents = pgTable(
  "documents",
  {
    id: id(),
    orgId: orgId(),
    branchId: uuid("branch_id").notNull(),
    kind: text("kind", { enum: ALL_DOCUMENT_KINDS as [string, ...string[]] }).notNull(),
    /** Given when the document is issued. */
    number: text("number"),
    /** Given to a bill for which the buyer has to write the invoice: reverse charge, unregistered vendor. */
    selfNumber: text("self_number"),
    /** The vendor's own number on a bill. */
    reference: text("reference").notNull().default(""),
    contactId: uuid("contact_id").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    placeOfSupply: text("place_of_supply").notNull(),
    /** The buyer pays the GST to the government instead of the vendor. */
    reverseCharge: boolean("reverse_charge").notNull().default(false),
    /** A note that also brings the goods back. */
    returnsStock: boolean("returns_stock").notNull().default(false),
    notes: text("notes").notNull().default(""),
    /** Where the goods of an order go, when not to the branch itself. As text once it is issued. */
    shipToId: uuid("ship_to_id"),
    shipTo: text("ship_to"),
    /** The terms and conditions of the day it was issued. */
    terms: text("terms"),
    taxable: paise("taxable").notNull(),
    cgst: paise("cgst").notNull(),
    sgst: paise("sgst").notNull(),
    igst: paise("igst").notNull(),
    /** What the other party owes or is owed. Without the tax when the charge is reversed. */
    total: paise("total").notNull(),
    /** Held back from a bill as tax. It counts as settled, because the vendor is not owed it. */
    tdsKind: text("tds_kind", { enum: ALL_TDS_KINDS }),
    /** The amount it is worked out from, which can include earlier bills. */
    tdsBase: paise("tds_base").notNull().default(0),
    /** In hundredths of a percent. */
    tdsRate: integer("tds_rate").notNull().default(0),
    tds: paise("tds").notNull().default(0),
    /** Paid, covered by notes, or held back as tax. */
    settled: paise("settled").notNull().default(0),
    status: text("status", { enum: DOCUMENT_STATUSES }).notNull().default("draft"),
    version: integer("version").notNull().default(1),
    /** The quote or order it came from, or the invoice a note reduces. */
    sourceId: uuid("source_id"),
    seller: jsonb("seller").$type<PartyCopy>(),
    buyer: jsonb("buyer").$type<PartyCopy>(),
    entryId: uuid("entry_id"),
    /** Counts the changes made to an issued order or bill. */
    revision: integer("revision").notNull().default(0),
    /** Set by the database: the transaction that last changed it that way. */
    revisedIn: text("revised_in").notNull().default(""),
    /** A change that waits for approval. The document stays as it is until then. */
    pendingChange: jsonb("pending_change").$type<PendingChange>(),
    /**
     * The month of the GST return it belongs to, such as "2026-12". A bill that comes after its
     * own month was filed goes into the next one. Empty without a GSTIN.
     */
    taxPeriod: text("tax_period"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    unique("documents_org_id").on(table.orgId, table.id),
    unique("documents_org_number").on(table.orgId, table.kind, table.number),
    index("documents_list").on(table.orgId, table.kind, table.date, table.id),
    index("documents_contact").on(table.orgId, table.contactId, table.date),
    index("documents_source").on(table.sourceId),
    index("documents_tax_period").on(table.orgId, table.taxPeriod, table.kind),
    index("documents_due")
      .on(table.orgId, table.dueDate)
      .where(sql`${table.status} = 'open' and ${table.settled} < ${table.total}`),
    // A vendor may start its numbers again each financial year.
    uniqueIndex("documents_vendor_number")
      .on(
        table.orgId,
        table.contactId,
        table.reference,
        sql`(extract(year from (${table.date} - interval '3 months')))`
      )
      .where(
        sql`${table.kind} = 'bill' and ${table.reference} <> '' and ${table.status} not in ('cancelled', 'discarded')`
      ),
    check("documents_settled", sql`${table.settled} between 0 and ${table.total}`),
    check("documents_tds", sql`${table.tds} between 0 and ${table.total}`),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.contactId],
      foreignColumns: [contacts.orgId, contacts.id],
    }),
    foreignKey({
      columns: [table.orgId, table.sourceId],
      foreignColumns: [table.orgId, table.id],
    }),
    foreignKey({
      columns: [table.orgId, table.entryId],
      foreignColumns: [journalEntries.orgId, journalEntries.id],
    }),
  ]
)

/** An invoice that is written again and again. Each time it makes a draft to check. */
export const recurringInvoices = pgTable(
  "recurring_invoices",
  {
    id: id(),
    orgId: orgId(),
    branchId: uuid("branch_id").notNull(),
    /** The invoice that is copied. */
    sourceId: uuid("source_id").notNull(),
    every: text("every", { enum: EVERY }).notNull(),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    endsOn: date("ends_on", { mode: "string" }),
    made: integer("made").notNull().default(0),
    nextOn: date("next_on", { mode: "string" }).notNull(),
    active: boolean("active").notNull().default(true),
    lastId: uuid("last_id"),
    /** Why the last draft could not be written. */
    problem: text("problem").notNull().default(""),
    /** The drafts are written in this person's name, with the rights they have then. */
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    unique("recurring_invoices_source").on(table.orgId, table.sourceId),
    index("recurring_invoices_due")
      .on(table.nextOn)
      .where(sql`${table.active}`),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.sourceId],
      foreignColumns: [documents.orgId, documents.id],
    }),
  ]
)

/** Money spent without a bill: paid at once, or claimed by an employee and paid back. */
export const expenses = pgTable(
  "expenses",
  {
    id: id(),
    orgId: orgId(),
    branchId: uuid("branch_id").notNull(),
    /** Empty when the business paid it itself. */
    employeeId: uuid("employee_id"),
    date: date("date", { mode: "string" }).notNull(),
    accountId: uuid("account_id").notNull(),
    amount: paise("amount").notNull(),
    description: text("description").notNull(),
    payee: text("payee").notNull().default(""),
    status: text("status", { enum: EXPENSE_STATUSES }).notNull(),
    paidFromId: uuid("paid_from_id"),
    paidOn: date("paid_on", { mode: "string" }),
    entryId: uuid("entry_id"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    unique("expenses_org_id").on(table.orgId, table.id),
    index("expenses_list").on(table.orgId, table.date, table.id),
    index("expenses_employee").on(table.orgId, table.employeeId, table.date),
    check("expenses_amount", sql`${table.amount} > 0`),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.accountId],
      foreignColumns: [accounts.orgId, accounts.id],
    }),
    foreignKey({
      columns: [table.orgId, table.employeeId],
      foreignColumns: [employees.orgId, employees.id],
    }),
    foreignKey({
      columns: [table.orgId, table.entryId],
      foreignColumns: [journalEntries.orgId, journalEntries.id],
    }),
  ]
)

/** What a branch means to earn or spend on an account in one month. */
export const budgets = pgTable(
  "budgets",
  {
    orgId: orgId(),
    branchId: uuid("branch_id").notNull(),
    accountId: uuid("account_id").notNull(),
    /** Such as "2026-12". */
    month: text("month").notNull(),
    amount: paise("amount").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.branchId, table.accountId, table.month] }),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.accountId],
      foreignColumns: [accounts.orgId, accounts.id],
    }),
  ]
)

/** An advance, or part of it, given back. */
export const refunds = pgTable(
  "refunds",
  {
    id: id(),
    orgId: orgId(),
    branchId: uuid("branch_id").notNull(),
    paymentId: uuid("payment_id").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    amount: paise("amount").notNull(),
    accountId: uuid("account_id").notNull(),
    entryId: uuid("entry_id").notNull(),
    cancelledAt: moment("cancelled_at"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    index("refunds_payment").on(table.orgId, table.paymentId),
    check("refunds_amount", sql`${table.amount} > 0`),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.paymentId],
      foreignColumns: [payments.orgId, payments.id],
    }),
    foreignKey({
      columns: [table.orgId, table.entryId],
      foreignColumns: [journalEntries.orgId, journalEntries.id],
    }),
  ]
)

/** GSTINs that file their returns once a quarter instead of every month. */
export const gstQuarterly = pgTable(
  "gst_quarterly",
  {
    orgId: orgId(),
    gstin: text("gstin").notNull(),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.gstin] })]
)

/** What the government's portal gave an invoice or credit note. */
export const einvoices = pgTable(
  "einvoices",
  {
    orgId: orgId(),
    documentId: uuid("document_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    irn: text("irn").notNull(),
    ackNumber: text("ack_number").notNull(),
    ackDate: date("ack_date", { mode: "string" }).notNull(),
    signedQr: text("signed_qr").notNull(),
    ewayBill: text("eway_bill").notNull().default(""),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.documentId] }),
    foreignKey({
      columns: [table.orgId, table.documentId],
      foreignColumns: [documents.orgId, documents.id],
    }),
  ]
)

/** Lets other software read an organisation's records, with the rights of whoever made it. */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: id(),
    orgId: orgId(),
    name: text("name").notNull(),
    /** Only its fingerprint is kept, so a copy of the database cannot be used to sign in. */
    tokenHash: bytes("token_hash").notNull().unique(),
    /** The first letters, to tell keys apart. */
    starts: text("starts").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    lastUsedAt: moment("last_used_at"),
    revokedAt: moment("revoked_at"),
  },
  (table) => [index("api_keys_org").on(table.orgId)]
)

/** The photo or PDF of the bill behind an expense, encrypted. One for each. */
export const expenseBills = pgTable(
  "expense_bills",
  {
    orgId: orgId(),
    expenseId: uuid("expense_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    name: text("name").notNull(),
    type: text("type", { enum: FILE_TYPES }).notNull(),
    bytes: integer("bytes").notNull(),
    sealed: bytes("sealed").notNull(),
    addedBy: uuid("added_by")
      .notNull()
      .references(() => users.id),
    addedAt: moment("added_at").notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.expenseId] }),
    foreignKey({
      columns: [table.orgId, table.expenseId],
      foreignColumns: [expenses.orgId, expenses.id],
    }),
  ]
)

/** Photos and PDFs kept with a document, such as the vendor's own bill. Encrypted. */
export const documentFiles = pgTable(
  "document_files",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    documentId: uuid("document_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    name: text("name").notNull(),
    type: text("type", { enum: FILE_TYPES }).notNull(),
    bytes: integer("bytes").notNull(),
    sealed: bytes("sealed").notNull(),
    addedBy: uuid("added_by")
      .notNull()
      .references(() => users.id),
    addedAt: moment("added_at").notNull().defaultNow(),
  },
  (table) => [
    index("document_files_document").on(table.documentId, table.id),
    foreignKey({
      columns: [table.orgId, table.documentId],
      foreignColumns: [documents.orgId, documents.id],
    }),
  ]
)

/** What people say to each other about a document. Add-only. */
export const documentComments = pgTable(
  "document_comments",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    documentId: uuid("document_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id),
    text: text("text").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    index("document_comments_document").on(table.documentId, table.id),
    foreignKey({
      columns: [table.orgId, table.documentId],
      foreignColumns: [documents.orgId, documents.id],
    }),
  ]
)

/** Each time a customer was asked to pay an invoice. Add-only. */
export const paymentReminders = pgTable(
  "payment_reminders",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    documentId: uuid("document_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    sentTo: text("sent_to").notNull(),
    automatic: boolean("automatic").notNull(),
    sentBy: uuid("sent_by")
      .notNull()
      .references(() => users.id),
    sentAt: moment("sent_at").notNull().defaultNow(),
  },
  (table) => [
    index("payment_reminders_document").on(table.documentId, table.id),
    foreignKey({
      columns: [table.orgId, table.documentId],
      foreignColumns: [documents.orgId, documents.id],
    }),
  ]
)

export const reminderSettings = pgTable("reminder_settings", {
  orgId: uuid("org_id")
    .primaryKey()
    .references(() => organisations.id),
  active: boolean("active").notNull(),
  /** Days after the last day to pay. Before it is below zero. */
  days: integer("days").array().notNull(),
  message: text("message").notNull(),
  /** They go out in this person's name, and stop when the person may no longer send invoices. */
  savedBy: uuid("saved_by")
    .notNull()
    .references(() => users.id),
})

export const documentLines = pgTable(
  "document_lines",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    documentId: uuid("document_id").notNull(),
    lineNumber: smallint("line_number").notNull(),
    itemId: uuid("item_id"),
    /** Where a cost with no item goes, such as rent. */
    accountId: uuid("account_id"),
    description: text("description").notNull(),
    hsn: text("hsn").notNull().default(""),
    unit: text("unit").notNull().default(""),
    /** How many of the item's own unit one of these is, and the name of that unit. */
    perUnit: thousandths("per_unit").notNull().default(1000),
    baseUnit: text("base_unit").notNull().default(""),
    quantity: thousandths("quantity").notNull(),
    rate: paise("rate").notNull(),
    discount: basisPoints("discount").notNull().default(0),
    gstRate: basisPoints("gst_rate").notNull(),
    taxable: paise("taxable").notNull(),
    cgst: paise("cgst").notNull(),
    sgst: paise("sgst").notNull(),
    igst: paise("igst").notNull(),
    /** What the goods had cost, filled in when the stock moves. */
    cost: paise("cost").notNull().default(0),
    /** Typed: the batch that comes in, or the one to take. Empty for what expires first. */
    batch: text("batch").notNull().default(""),
    expiresOn: date("expires_on", { mode: "string" }),
    /** What really moved, filled in like the cost. */
    batches: jsonb("batches").$type<BatchPart[]>().notNull().default([]),
    /** The line of the invoice or bill that a note reduces. */
    sourceLineId: uuid("source_line_id"),
  },
  (table) => [
    unique("document_lines_org_id").on(table.orgId, table.id),
    unique("document_lines_order").on(table.documentId, table.lineNumber),
    index("document_lines_item").on(table.orgId, table.itemId),
    index("document_lines_source").on(table.sourceLineId),
    check("document_lines_quantity", sql`${table.quantity} > 0 and ${table.perUnit} > 0`),
    foreignKey({
      columns: [table.orgId, table.documentId],
      foreignColumns: [documents.orgId, documents.id],
    }),
    foreignKey({
      columns: [table.orgId, table.itemId],
      foreignColumns: [items.orgId, items.id],
    }),
    foreignKey({
      columns: [table.orgId, table.accountId],
      foreignColumns: [accounts.orgId, accounts.id],
    }),
    foreignKey({
      columns: [table.orgId, table.sourceLineId],
      foreignColumns: [table.orgId, table.id],
    }),
  ]
)

export type PlannedSettlement = {
  documentId: string
  amount: number
  /** Held back by the customer on top of it. */
  tds?: number
}

/** Money received from customers and paid to vendors. */
export const payments = pgTable(
  "payments",
  {
    id: id(),
    orgId: orgId(),
    branchId: uuid("branch_id").notNull(),
    kind: text("kind", { enum: ["received", "paid"] }).notNull(),
    number: text("number"),
    contactId: uuid("contact_id").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    amount: paise("amount").notNull(),
    /** Used for invoices or bills. The rest waits on the contact as an advance. */
    used: paise("used").notNull().default(0),
    /** The bank or cash account. */
    accountId: uuid("account_id").notNull(),
    reference: text("reference").notNull().default(""),
    /** What to settle once the payment is approved. */
    plan: jsonb("plan").$type<PlannedSettlement[]>().notNull(),
    status: text("status", {
      enum: ["approval", "posted", "stopped", "cancelled"],
    }).notNull(),
    entryId: uuid("entry_id"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    unique("payments_org_id").on(table.orgId, table.id),
    unique("payments_org_number").on(table.orgId, table.kind, table.number),
    index("payments_list").on(table.orgId, table.kind, table.date, table.id),
    index("payments_contact").on(table.orgId, table.contactId, table.date),
    check(
      "payments_amount",
      sql`${table.amount} > 0 and ${table.used} between 0 and ${table.amount}`
    ),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.contactId],
      foreignColumns: [contacts.orgId, contacts.id],
    }),
    foreignKey({
      columns: [table.orgId, table.accountId],
      foreignColumns: [accounts.orgId, accounts.id],
    }),
    foreignKey({
      columns: [table.orgId, table.entryId],
      foreignColumns: [journalEntries.orgId, journalEntries.id],
    }),
  ]
)

/** One amount of a payment or note, used for one invoice or bill. */
/** What closes an invoice without money: TDS that the customer held back, or a bad debt. */
export const deductions = pgTable(
  "deductions",
  {
    id: id(),
    orgId: orgId(),
    /** The branch of the invoice. */
    branchId: uuid("branch_id").notNull(),
    documentId: uuid("document_id").notNull(),
    /** The receipt it came with, if any. */
    paymentId: uuid("payment_id"),
    kind: text("kind", { enum: DEDUCTIONS }).notNull(),
    date: date("date", { mode: "string" }).notNull(),
    amount: paise("amount").notNull(),
    note: text("note").notNull().default(""),
    entryId: uuid("entry_id").notNull(),
    cancelledAt: moment("cancelled_at"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    unique("deductions_org_id").on(table.orgId, table.id),
    index("deductions_document").on(table.documentId),
    index("deductions_payment").on(table.paymentId),
    index("deductions_date").on(table.orgId, table.kind, table.date),
    check("deductions_amount", sql`${table.amount} > 0`),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.documentId],
      foreignColumns: [documents.orgId, documents.id],
    }),
    foreignKey({
      columns: [table.orgId, table.paymentId],
      foreignColumns: [payments.orgId, payments.id],
    }),
    foreignKey({
      columns: [table.orgId, table.entryId],
      foreignColumns: [journalEntries.orgId, journalEntries.id],
    }),
  ]
)

export const settlements = pgTable(
  "settlements",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    documentId: uuid("document_id").notNull(),
    paymentId: uuid("payment_id"),
    noteId: uuid("note_id"),
    deductionId: uuid("deduction_id"),
    amount: paise("amount").notNull(),
    createdAt: createdAt(),
    /** Set when the payment or note was cancelled. */
    undoneAt: moment("undone_at"),
  },
  (table) => [
    index("settlements_document").on(table.documentId),
    index("settlements_payment").on(table.paymentId),
    index("settlements_note").on(table.noteId),
    index("settlements_deduction").on(table.deductionId),
    foreignKey({
      columns: [table.orgId, table.deductionId],
      foreignColumns: [deductions.orgId, deductions.id],
    }),
    check("settlements_amount", sql`${table.amount} > 0`),
    check(
      "settlements_from",
      sql`num_nonnulls(${table.paymentId}, ${table.noteId}, ${table.deductionId}) = 1`
    ),
    foreignKey({
      columns: [table.orgId, table.documentId],
      foreignColumns: [documents.orgId, documents.id],
    }),
    foreignKey({
      columns: [table.orgId, table.noteId],
      foreignColumns: [documents.orgId, documents.id],
    }),
    foreignKey({
      columns: [table.orgId, table.paymentId],
      foreignColumns: [payments.orgId, payments.id],
    }),
  ]
)

// ---------- Stock ----------

/** What each branch has now, and what it cost. */
/** The batches of items that have them. All branches share the number and the day. */
export const batches = pgTable(
  "batches",
  {
    id: id(),
    orgId: orgId(),
    itemId: uuid("item_id").notNull(),
    number: text("number").notNull(),
    expiresOn: date("expires_on", { mode: "string" }),
    createdAt: createdAt(),
  },
  (table) => [
    unique("batches_org_id").on(table.orgId, table.id),
    uniqueIndex("batches_number").on(table.itemId, sql`lower(${table.number})`),
    foreignKey({
      columns: [table.orgId, table.itemId],
      foreignColumns: [items.orgId, items.id],
    }),
  ]
)

/** How much of each batch is in a branch. It is a part of the branch's stock, never more. */
export const batchStock = pgTable(
  "batch_stock",
  {
    orgId: uuid("org_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    quantity: thousandths("quantity").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.branchId, table.batchId] }),
    index("batch_stock_batch").on(table.orgId, table.batchId),
    check("batch_stock_not_negative", sql`${table.quantity} >= 0`),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.batchId],
      foreignColumns: [batches.orgId, batches.id],
    }),
  ]
)

export const branchStock = pgTable(
  "branch_stock",
  {
    orgId: uuid("org_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    itemId: uuid("item_id").notNull(),
    quantity: thousandths("quantity").notNull(),
    value: paise("value").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.branchId, table.itemId] }),
    index("branch_stock_item").on(table.orgId, table.itemId),
    check(
      "branch_stock_not_negative",
      sql`${table.quantity} >= 0 and ${table.value} >= 0 and (${table.quantity} > 0 or ${table.value} = 0)`
    ),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.itemId],
      foreignColumns: [items.orgId, items.id],
    }),
  ]
)

/** Every change of stock. Add-only. */
export const stockMovements = pgTable(
  "stock_movements",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    itemId: uuid("item_id").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    /** Positive when goods come in. */
    quantity: thousandths("quantity").notNull(),
    value: paise("value").notNull(),
    /** What was there afterwards. */
    quantityAfter: thousandths("quantity_after").notNull(),
    valueAfter: paise("value_after").notNull(),
    sourceType: text("source_type").notNull(),
    sourceId: uuid("source_id").notNull(),
    /** The document's number, for lists. */
    label: text("label").notNull(),
    /** Without the goods that have no batch. */
    batches: jsonb("batches").$type<BatchPart[]>().notNull().default([]),
    createdAt: createdAt(),
  },
  (table) => [
    index("stock_movements_day").on(table.orgId, table.date),
    index("stock_movements_item").on(table.orgId, table.itemId, table.id),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.itemId],
      foreignColumns: [items.orgId, items.id],
    }),
  ]
)

export type AdjustmentLine = {
  itemId: string
  /** Positive to add, negative to take away. */
  quantity: number
  /** Cost of one unit, only when adding. */
  unitCost: number
  batch?: string
  expiresOn?: string | null
}

export const stockAdjustments = pgTable(
  "stock_adjustments",
  {
    id: id(),
    orgId: orgId(),
    branchId: uuid("branch_id").notNull(),
    number: text("number"),
    date: date("date", { mode: "string" }).notNull(),
    reason: text("reason").notNull(),
    /** Where the difference goes in the books. */
    accountId: uuid("account_id").notNull(),
    lines: jsonb("lines").$type<AdjustmentLine[]>().notNull(),
    /** Value of what was added plus what was taken away. */
    amount: paise("amount").notNull(),
    status: text("status", { enum: ["approval", "posted", "stopped"] }).notNull(),
    entryId: uuid("entry_id"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    index("stock_adjustments_list").on(table.orgId, table.date, table.id),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.accountId],
      foreignColumns: [accounts.orgId, accounts.id],
    }),
    foreignKey({
      columns: [table.orgId, table.entryId],
      foreignColumns: [journalEntries.orgId, journalEntries.id],
    }),
  ]
)

export type TransferLine = {
  itemId: string
  quantity: number
  /** Cost of these goods, which is also their value for GST. */
  value: number
  gstRate: number
  cgst: number
  sgst: number
  igst: number
  /** What was sent, so that the same arrives. */
  batches?: BatchPart[]
}

/** Goods sent from one branch to another. They are on the road until the other branch receives them. */
export const stockTransfers = pgTable(
  "stock_transfers",
  {
    id: id(),
    orgId: orgId(),
    fromBranchId: uuid("from_branch_id").notNull(),
    toBranchId: uuid("to_branch_id").notNull(),
    /** A tax invoice number between two GSTINs, otherwise a delivery challan number. */
    number: text("number").notNull(),
    isTaxInvoice: boolean("is_tax_invoice").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    notes: text("notes").notNull().default(""),
    lines: jsonb("lines").$type<TransferLine[]>().notNull(),
    value: paise("value").notNull(),
    tax: paise("tax").notNull(),
    status: text("status", { enum: ["sent", "received", "cancelled"] })
      .notNull()
      .default("sent"),
    sentEntryId: uuid("sent_entry_id").notNull(),
    receivedOn: date("received_on", { mode: "string" }),
    receivedBy: uuid("received_by").references(() => users.id),
    receivedEntryId: uuid("received_entry_id"),
    /** The GST months of the sender and the receiver, only for a tax invoice. */
    taxPeriod: text("tax_period"),
    receivedTaxPeriod: text("received_tax_period"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    unique("stock_transfers_number").on(table.orgId, table.number),
    index("stock_transfers_list").on(table.orgId, table.date, table.id),
    check(
      "stock_transfers_two_branches",
      sql`${table.fromBranchId} <> ${table.toBranchId}`
    ),
    foreignKey({
      columns: [table.orgId, table.fromBranchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.toBranchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.sentEntryId],
      foreignColumns: [journalEntries.orgId, journalEntries.id],
    }),
    foreignKey({
      columns: [table.orgId, table.receivedEntryId],
      foreignColumns: [journalEntries.orgId, journalEntries.id],
    }),
  ]
)

// ---------- GST returns ----------

export const GST_FORMS = ["GSTR-1", "GSTR-3B"] as const
export type GstForm = (typeof GST_FORMS)[number]

/** A return that was filed on the government's portal. Its month is locked from then on. */
export const gstReturns = pgTable(
  "gst_returns",
  {
    id: id(),
    orgId: orgId(),
    gstin: text("gstin").notNull(),
    form: text("form", { enum: GST_FORMS }).notNull(),
    /** Such as "2026-12". */
    period: text("period").notNull(),
    filedOn: date("filed_on", { mode: "string" }).notNull(),
    /** The acknowledgement number the portal gives. */
    reference: text("reference").notNull(),
    /** The figures as they were filed. */
    figures: jsonb("figures").$type<Record<string, number>>().notNull(),
    filedBy: uuid("filed_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    /** Set when it was marked as filed by mistake. */
    undoneAt: moment("undone_at"),
  },
  (table) => [
    uniqueIndex("gst_returns_once")
      .on(table.orgId, table.gstin, table.form, table.period)
      .where(sql`${table.undoneAt} is null`),
    check("gst_returns_period", sql`${table.period} ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'`),
  ]
)

/** What vendors reported about us, as downloaded from the portal (GSTR-2B). */
export const vendorReports = pgTable(
  "vendor_reports",
  {
    id: id(),
    orgId: orgId(),
    gstin: text("gstin").notNull(),
    period: text("period").notNull(),
    kind: text("kind", { enum: ["invoice", "creditNote", "debitNote"] }).notNull(),
    vendorGstin: text("vendor_gstin").notNull(),
    vendorName: text("vendor_name").notNull(),
    number: text("number").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    taxable: paise("taxable").notNull(),
    cgst: paise("cgst").notNull(),
    sgst: paise("sgst").notNull(),
    igst: paise("igst").notNull(),
    /** The portal says whether this tax can be claimed. */
    claimable: boolean("claimable").notNull(),
  },
  (table) => [index("vendor_reports_period").on(table.orgId, table.gstin, table.period)]
)

// ---------- People ----------

export const departments = pgTable(
  "departments",
  {
    id: id(),
    orgId: orgId(),
    name: text("name").notNull(),
    closedAt: moment("closed_at"),
  },
  (table) => [
    unique("departments_org_id").on(table.orgId, table.id),
    unique("departments_name").on(table.orgId, table.name),
  ]
)

/** Someone who works here. They may also have a sign-in, but do not need one. */
export const employees = pgTable(
  "employees",
  {
    id: id(),
    orgId: orgId(),
    /** Where they work now. Earlier branches are in their postings. */
    branchId: uuid("branch_id").notNull(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    /** Their own sign-in, found by this email once they join the organisation. */
    email: text("email").notNull().default(""),
    userId: uuid("user_id").references(() => users.id),
    phone: text("phone").notNull().default(""),
    // Private: only for HR and the person.
    address: text("address").notNull().default(""),
    birthDate: date("birth_date", { mode: "string" }),
    emergencyName: text("emergency_name").notNull().default(""),
    emergencyPhone: text("emergency_phone").notNull().default(""),
    joinedOn: date("joined_on", { mode: "string" }).notNull(),
    /** Empty when there is no probation. */
    probationUntil: date("probation_until", { mode: "string" }),
    confirmedOn: date("confirmed_on", { mode: "string" }),
    resignedOn: date("resigned_on", { mode: "string" }),
    lastDay: date("last_day", { mode: "string" }),
    /** The optional details the company asks for, encrypted as one piece. */
    extra: bytes("extra"),
    createdAt: createdAt(),
  },
  (table) => [
    unique("employees_org_id").on(table.orgId, table.id),
    unique("employees_code").on(table.orgId, table.code),
    unique("employees_user").on(table.orgId, table.userId),
    uniqueIndex("employees_email")
      .on(table.orgId, table.email)
      .where(sql`${table.email} <> ''`),
    index("employees_name").on(table.orgId, table.name, table.id),
    check("employees_email_lowercase", sql`${table.email} = lower(${table.email})`),
    check("employees_days", sql`${table.lastDay} >= ${table.joinedOn}`),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
  ]
)

/** Branch, department, job and manager from a day on. The latest one that has started counts. */
export const employeePostings = pgTable(
  "employee_postings",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    branchId: uuid("branch_id").notNull(),
    departmentId: uuid("department_id"),
    jobTitle: text("job_title").notNull(),
    managerId: uuid("manager_id"),
  },
  (table) => [
    unique("employee_postings_day").on(table.employeeId, table.startsOn),
    index("employee_postings_manager").on(table.orgId, table.managerId),
    foreignKey({
      columns: [table.orgId, table.employeeId],
      foreignColumns: [employees.orgId, employees.id],
    }),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.departmentId],
      foreignColumns: [departments.orgId, departments.id],
    }),
    foreignKey({
      columns: [table.orgId, table.managerId],
      foreignColumns: [employees.orgId, employees.id],
    }),
  ]
)

/** What has to be done when someone joins or leaves. */
export const employeeTasks = pgTable(
  "employee_tasks",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    kind: text("kind", { enum: ["joining", "leaving"] }).notNull(),
    title: text("title").notNull(),
    doneAt: moment("done_at"),
    doneBy: uuid("done_by").references(() => users.id),
  },
  (table) => [
    index("employee_tasks_employee").on(table.employeeId),
    foreignKey({
      columns: [table.orgId, table.employeeId],
      foreignColumns: [employees.orgId, employees.id],
    }),
  ]
)

// ---------- Working time ----------

/** Times are minutes after midnight. A shift that ends before it starts goes on into the next day. */
/** Papers such as an identity card or a contract. Only what is known about them. */
export const employeeFiles = pgTable(
  "employee_files",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    kind: text("kind", { enum: FILE_KINDS }).notNull(),
    name: text("name").notNull(),
    type: text("type", { enum: FILE_TYPES }).notNull(),
    bytes: integer("bytes").notNull(),
    /** The person can see it under My work. */
    isShared: boolean("is_shared").notNull(),
    addedBy: uuid("added_by")
      .notNull()
      .references(() => users.id),
    addedAt: moment("added_at").notNull().defaultNow(),
  },
  (table) => [
    unique("employee_files_org_id").on(table.orgId, table.id),
    index("employee_files_employee").on(table.orgId, table.employeeId, table.addedAt),
    foreignKey({
      columns: [table.orgId, table.employeeId],
      foreignColumns: [employees.orgId, employees.id],
    }),
  ]
)

/** The contents, encrypted. Apart from the table above, so that no list ever loads them. */
export const employeeFileContents = pgTable(
  "employee_file_contents",
  {
    fileId: uuid("file_id").primaryKey(),
    orgId: uuid("org_id").notNull(),
    sealed: bytes("sealed").notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.orgId, table.fileId],
      foreignColumns: [employeeFiles.orgId, employeeFiles.id],
    }).onDelete("cascade"),
  ]
)

export const shifts = pgTable(
  "shifts",
  {
    id: id(),
    orgId: orgId(),
    name: text("name").notNull(),
    startsAt: smallint("starts_at").notNull(),
    endsAt: smallint("ends_at").notNull(),
    breakMinutes: smallint("break_minutes").notNull(),
    /** Coming this much later is not late. */
    graceMinutes: smallint("grace_minutes").notNull(),
    /** Work needed for a full and for half a day. */
    fullDayMinutes: smallint("full_day_minutes").notNull(),
    halfDayMinutes: smallint("half_day_minutes").notNull(),
    /** 0 is Sunday. */
    offDays: jsonb("off_days").$type<number[]>().notNull(),
    /** For everyone who has no other shift. */
    isDefault: boolean("is_default").notNull().default(false),
    closedAt: moment("closed_at"),
  },
  (table) => [
    unique("shifts_org_id").on(table.orgId, table.id),
    unique("shifts_name").on(table.orgId, table.name),
    uniqueIndex("shifts_one_default")
      .on(table.orgId)
      .where(sql`${table.isDefault}`),
  ]
)

export const shiftAssignments = pgTable(
  "shift_assignments",
  {
    orgId: uuid("org_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    shiftId: uuid("shift_id").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.employeeId, table.startsOn] }),
    foreignKey({
      columns: [table.orgId, table.employeeId],
      foreignColumns: [employees.orgId, employees.id],
    }),
    foreignKey({
      columns: [table.orgId, table.shiftId],
      foreignColumns: [shifts.orgId, shifts.id],
    }),
  ]
)

export const holidays = pgTable(
  "holidays",
  {
    id: id(),
    orgId: orgId(),
    /** Empty for every branch. */
    branchId: uuid("branch_id"),
    date: date("date", { mode: "string" }).notNull(),
    name: text("name").notNull(),
  },
  (table) => [
    unique("holidays_once")
      .on(table.orgId, table.date, table.branchId)
      .nullsNotDistinct(),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
  ]
)

/** Every check-in and check-out, by the person or from a device. Add-only. */
export const punches = pgTable(
  "punches",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    at: moment("at").notNull(),
    source: text("source", { enum: ["self", "device"] }).notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique("punches_once").on(table.employeeId, table.at),
    index("punches_of_organisation").on(table.orgId, table.at),
    foreignKey({
      columns: [table.orgId, table.employeeId],
      foreignColumns: [employees.orgId, employees.id],
    }),
  ]
)

/** Replaces the times of one day. The latest approved one counts. */
export const attendanceCorrections = pgTable(
  "attendance_corrections",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    /** Both empty means the person was not there. */
    cameAt: moment("came_at"),
    leftAt: moment("left_at"),
    reason: text("reason").notNull(),
    status: text("status", { enum: ["approval", "approved", "stopped"] }).notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    index("attendance_corrections_day").on(table.employeeId, table.date),
    check("attendance_corrections_order", sql`${table.leftAt} > ${table.cameAt}`),
    check(
      "attendance_corrections_both",
      sql`(${table.cameAt} is null) = (${table.leftAt} is null)`
    ),
    foreignKey({
      columns: [table.orgId, table.employeeId],
      foreignColumns: [employees.orgId, employees.id],
    }),
  ]
)

/** A month that is finished. Pay is worked out from it, so nothing in it can change any more. */
export const attendanceMonths = pgTable(
  "attendance_months",
  {
    id: id(),
    orgId: orgId(),
    month: text("month").notNull(),
    closedBy: uuid("closed_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    reopenedAt: moment("reopened_at"),
  },
  (table) => [
    unique("attendance_months_org_id").on(table.orgId, table.id),
    uniqueIndex("attendance_months_once")
      .on(table.orgId, table.month)
      .where(sql`${table.reopenedAt} is null`),
    check(
      "attendance_months_month",
      sql`${table.month} ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'`
    ),
  ]
)

/** Each day of a closed month, as it was worked out on closing. Counted in half days. */
export const attendanceDays = pgTable(
  "attendance_days",
  {
    orgId: uuid("org_id").notNull(),
    closingId: uuid("closing_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    branchId: uuid("branch_id").notNull(),
    present: smallint("present").notNull(),
    paidLeave: smallint("paid_leave").notNull(),
    unpaidLeave: smallint("unpaid_leave").notNull(),
    holiday: smallint("holiday").notNull(),
    off: smallint("off").notNull(),
    absent: smallint("absent").notNull(),
    cameAt: moment("came_at"),
    leftAt: moment("left_at"),
    workedMinutes: smallint("worked_minutes").notNull(),
    lateMinutes: smallint("late_minutes").notNull(),
    overtimeMinutes: smallint("overtime_minutes").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.closingId, table.employeeId, table.date] }),
    index("attendance_days_employee").on(table.employeeId, table.date),
    check(
      "attendance_days_whole",
      sql`${table.present} + ${table.paidLeave} + ${table.unpaidLeave} + ${table.holiday} + ${table.off} + ${table.absent} = 2`
    ),
    foreignKey({
      columns: [table.orgId, table.closingId],
      foreignColumns: [attendanceMonths.orgId, attendanceMonths.id],
    }),
    foreignKey({
      columns: [table.orgId, table.employeeId],
      foreignColumns: [employees.orgId, employees.id],
    }),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
  ]
)

// ---------- Leave ----------

/** All leave is counted in half days, and a leave year is a calendar year. */
export const leaveTypes = pgTable(
  "leave_types",
  {
    id: id(),
    orgId: orgId(),
    name: text("name").notNull(),
    paid: boolean("paid").notNull(),
    /** Half days for a whole year. Not used for unpaid leave, which has no limit. */
    perYear: smallint("per_year").notNull(),
    /** All at once in January, or a twelfth each month. */
    given: text("given", { enum: ["yearly", "monthly"] }).notNull(),
    /** Half days that go along into the next year. */
    carryMax: smallint("carry_max").notNull(),
    closedAt: moment("closed_at"),
  },
  (table) => [
    unique("leave_types_org_id").on(table.orgId, table.id),
    unique("leave_types_name").on(table.orgId, table.name),
  ]
)

/** Leave a person got. What they took is in leave_days. Add-only. */
export const leaveEntries = pgTable(
  "leave_entries",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    leaveTypeId: uuid("leave_type_id").notNull(),
    year: smallint("year").notNull(),
    kind: text("kind", { enum: ["given", "carried", "changed"] }).notNull(),
    halfDays: smallint("half_days").notNull(),
    /** Such as "2026" or "2026-12", so that nothing is given twice. */
    period: text("period"),
    note: text("note").notNull().default(""),
    createdAt: createdAt(),
  },
  (table) => [
    index("leave_entries_balance").on(table.employeeId, table.year, table.leaveTypeId),
    unique("leave_entries_once").on(table.employeeId, table.leaveTypeId, table.period),
    foreignKey({
      columns: [table.orgId, table.employeeId],
      foreignColumns: [employees.orgId, employees.id],
    }),
    foreignKey({
      columns: [table.orgId, table.leaveTypeId],
      foreignColumns: [leaveTypes.orgId, leaveTypes.id],
    }),
  ]
)

export const leaveRequests = pgTable(
  "leave_requests",
  {
    id: id(),
    orgId: orgId(),
    employeeId: uuid("employee_id").notNull(),
    leaveTypeId: uuid("leave_type_id").notNull(),
    from: date("from_day", { mode: "string" }).notNull(),
    to: date("to_day", { mode: "string" }).notNull(),
    halfDays: smallint("half_days").notNull(),
    reason: text("reason").notNull(),
    status: text("status", {
      enum: ["approval", "approved", "stopped", "cancelled"],
    }).notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    unique("leave_requests_org_id").on(table.orgId, table.id),
    index("leave_requests_list").on(table.orgId, table.from, table.id),
    index("leave_requests_employee").on(table.employeeId, table.from),
    foreignKey({
      columns: [table.orgId, table.employeeId],
      foreignColumns: [employees.orgId, employees.id],
    }),
    foreignKey({
      columns: [table.orgId, table.leaveTypeId],
      foreignColumns: [leaveTypes.orgId, leaveTypes.id],
    }),
  ]
)

/** The half days of a request. Weekly days off and holidays are not in it. */
export const leaveDays = pgTable(
  "leave_days",
  {
    orgId: uuid("org_id").notNull(),
    requestId: uuid("request_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    /** 1 is the first half of the day. */
    half: smallint("half").notNull(),
    /** False once the request was refused, taken back or cancelled. */
    active: boolean("active").notNull().default(true),
  },
  (table) => [
    primaryKey({ columns: [table.requestId, table.date, table.half] }),
    uniqueIndex("leave_days_once")
      .on(table.employeeId, table.date, table.half)
      .where(sql`${table.active}`),
    check("leave_days_half", sql`${table.half} in (1, 2)`),
    foreignKey({
      columns: [table.orgId, table.requestId],
      foreignColumns: [leaveRequests.orgId, leaveRequests.id],
    }),
    foreignKey({
      columns: [table.orgId, table.employeeId],
      foreignColumns: [employees.orgId, employees.id],
    }),
  ]
)

// ---------- Payroll ----------
// PostgreSQL shows these rows only after a service has checked the right to see salaries. See
// "app.pay" in drizzle/0013_payroll_security.sql.

const employeeLink = (table: { orgId: AnyPgColumn; employeeId: AnyPgColumn }) =>
  foreignKey({
    columns: [table.orgId, table.employeeId],
    foreignColumns: [employees.orgId, employees.id],
  })

/** There is no row until someone has filled in the settings, and no pay run before that. */
export const paySettings = pgTable("pay_settings", {
  orgId: uuid("org_id")
    .primaryKey()
    .references(() => organisations.id),
  pfOn: boolean("pf_on").notNull(),
  pfCode: text("pf_code").notNull(),
  esiOn: boolean("esi_on").notNull(),
  esiCode: text("esi_code").notNull(),
  taxOn: boolean("tax_on").notNull(),
  tan: text("tan").notNull(),
  overtimePercent: smallint("overtime_percent").$type<0 | 100 | 200>().notNull(),
  taxPlaces: jsonb("tax_places").$type<{ branchId: string; place: string }[]>().notNull(),
})

/** Rates and limits set by law, each from a day on. */
export const payRules = pgTable(
  "pay_rules",
  {
    id: id(),
    orgId: orgId(),
    kind: text("kind", { enum: ["pf", "esi", "pt", "tax"] }).notNull(),
    /** Only for professional tax, such as "Karnataka". */
    place: text("place").notNull().default(""),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    values: jsonb("values").$type<PayRuleValues["values"]>().notNull(),
  },
  (table) => [
    unique("pay_rules_once").on(table.orgId, table.kind, table.place, table.startsOn),
    check("pay_rules_place", sql`(${table.kind} = 'pt') = (${table.place} <> '')`),
  ]
)

/** The parts a salary is made of. */
export const payComponents = pgTable(
  "pay_components",
  {
    id: id(),
    orgId: orgId(),
    name: text("name").notNull(),
    /** Counts as "wages" in the labour codes, and so for PF and ESI. */
    isWage: boolean("is_wage").notNull(),
    position: smallint("position").notNull(),
    closedAt: moment("closed_at"),
  },
  (table) => [
    uniqueIndex("pay_components_name")
      .on(table.orgId, sql`lower(${table.name})`)
      .where(sql`${table.closedAt} is null`),
  ]
)

export const payProfiles = pgTable(
  "pay_profiles",
  {
    employeeId: uuid("employee_id").primaryKey(),
    orgId: orgId(),
    /** Encrypted. Only the last four characters are readable. */
    pan: bytes("pan"),
    panEnd: text("pan_end").notNull().default(""),
    accountNumber: bytes("account_number"),
    accountEnd: text("account_end").notNull().default(""),
    ifsc: text("ifsc").notNull().default(""),
    uan: text("uan").notNull().default(""),
    esiNumber: text("esi_number").notNull().default(""),
    pf: boolean("pf").notNull().default(true),
    pfOnAll: boolean("pf_on_all").notNull().default(false),
    pension: boolean("pension").notNull().default(true),
    esi: boolean("esi").notNull().default(true),
    professionalTax: boolean("professional_tax").notNull().default(true),
    disabled: boolean("disabled").notNull().default(false),
  },
  (table) => [employeeLink(table)]
)

export type SalaryLine = { componentId: string; amount: number }

/** What someone earns in a full month, from a day on. */
export const salaries = pgTable(
  "salaries",
  {
    id: id(),
    orgId: orgId(),
    employeeId: uuid("employee_id").notNull(),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    lines: jsonb("lines").$type<SalaryLine[]>().notNull(),
    total: paise("total").notNull(),
    reason: text("reason").notNull(),
    status: text("status", { enum: ["approval", "approved", "stopped"] }).notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("salaries_day")
      .on(table.employeeId, table.startsOn)
      .where(sql`${table.status} <> 'stopped'`),
    check("salaries_total", sql`${table.total} > 0`),
    employeeLink(table),
  ]
)

/** Pay or a deduction of one month only. */
export const payExtras = pgTable(
  "pay_extras",
  {
    id: id(),
    orgId: orgId(),
    employeeId: uuid("employee_id").notNull(),
    month: text("month").notNull(),
    kind: text("kind").$type<ExtraKind>().notNull(),
    label: text("label").notNull(),
    amount: paise("amount").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    removedAt: moment("removed_at"),
  },
  (table) => [
    index("pay_extras_month").on(table.orgId, table.month),
    check("pay_extras_amount", sql`${table.amount} > 0`),
    employeeLink(table),
  ]
)

export const staffLoans = pgTable(
  "staff_loans",
  {
    id: id(),
    orgId: orgId(),
    employeeId: uuid("employee_id").notNull(),
    givenOn: date("given_on", { mode: "string" }).notNull(),
    amount: paise("amount").notNull(),
    monthly: paise("monthly").notNull(),
    paidBack: paise("paid_back").notNull().default(0),
    note: text("note").notNull(),
    entryId: uuid("entry_id").references(() => journalEntries.id),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    index("staff_loans_employee").on(table.employeeId),
    check("staff_loans_amounts", sql`${table.amount} > 0 and ${table.monthly} > 0`),
    check(
      "staff_loans_paid_back",
      sql`${table.paidBack} >= 0 and ${table.paidBack} <= ${table.amount}`
    ),
    employeeLink(table),
  ]
)

export const taxDeclarations = pgTable(
  "tax_declarations",
  {
    orgId: orgId(),
    employeeId: uuid("employee_id").notNull(),
    /** The financial year, such as "26-27". */
    year: text("year").notNull(),
    regime: text("regime", { enum: ["new", "old"] }).notNull(),
    deductions: paise("deductions").notNull(),
    earlierIncome: paise("earlier_income").notNull(),
    earlierTax: paise("earlier_tax").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.employeeId, table.year] }),
    check(
      "tax_declarations_amounts",
      sql`${table.deductions} >= 0 and ${table.earlierIncome} >= 0 and ${table.earlierTax} >= 0`
    ),
    employeeLink(table),
  ]
)

export const payRuns = pgTable(
  "pay_runs",
  {
    id: id(),
    orgId: orgId(),
    month: text("month").notNull(),
    status: text("status", {
      enum: ["draft", "approval", "finished", "discarded"],
    }).notNull(),
    version: integer("version").notNull().default(1),
    /** The rates and limits as they were used. */
    rules: jsonb("rules").$type<MonthRules>().notNull(),
    /** People who worked here but have no salary yet. */
    leftOut: jsonb("left_out").$type<{ id: string; name: string }[]>().notNull(),
    people: integer("people").notNull(),
    gross: paise("gross").notNull(),
    net: paise("net").notNull(),
    cost: paise("cost").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    finishedAt: moment("finished_at"),
    entryId: uuid("entry_id").references(() => journalEntries.id),
  },
  (table) => [
    unique("pay_runs_org_id").on(table.orgId, table.id),
    uniqueIndex("pay_runs_month")
      .on(table.orgId, table.month)
      .where(sql`${table.status} <> 'discarded'`),
  ]
)

export const salaryPayments = pgTable(
  "salary_payments",
  {
    id: id(),
    orgId: orgId(),
    runId: uuid("run_id").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    accountId: uuid("account_id").notNull(),
    amount: paise("amount").notNull(),
    people: integer("people").notNull(),
    entryId: uuid("entry_id").references(() => journalEntries.id),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    unique("salary_payments_org_id").on(table.orgId, table.id),
    foreignKey({
      columns: [table.orgId, table.runId],
      foreignColumns: [payRuns.orgId, payRuns.id],
    }),
    foreignKey({
      columns: [table.orgId, table.accountId],
      foreignColumns: [accounts.orgId, accounts.id],
    }),
  ]
)

/** One line on a payslip. Loans keep their id, to count what was paid back. */
export type PayslipLine = {
  kind: "earning" | "deduction"
  label: string
  amount: number
  loanId?: string
}
/** Who worked in two branches in one month costs both of them. */
export type BranchShare = { branchId: string; parts: number }

export const payslips = pgTable(
  "payslips",
  {
    id: id(),
    orgId: orgId(),
    runId: uuid("run_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    month: text("month").notNull(),
    // As they were on the last day of the month.
    branchId: uuid("branch_id").notNull(),
    department: text("department"),
    name: text("name").notNull(),
    code: text("code").notNull(),
    jobTitle: text("job_title").notNull(),
    /** Half days worked here, and the ones without pay. */
    employedHalves: smallint("employed_halves").notNull(),
    unpaidHalves: smallint("unpaid_halves").notNull(),
    lines: jsonb("lines").$type<PayslipLine[]>().notNull(),
    shares: jsonb("shares").$type<BranchShare[]>().notNull(),
    /** What payroll should look at before it goes on. */
    warnings: jsonb("warnings").$type<string[]>().notNull(),
    /** Everything earned and paid back, before deductions. */
    gross: paise("gross").notNull(),
    wages: paise("wages").notNull(),
    taxable: paise("taxable").notNull(),
    pfWages: paise("pf_wages").notNull(),
    pensionWages: paise("pension_wages").notNull(),
    pfEmployee: paise("pf_employee").notNull(),
    pfEmployer: paise("pf_employer").notNull(),
    pension: paise("pension").notNull(),
    insurance: paise("insurance").notNull(),
    pfAdmin: paise("pf_admin").notNull(),
    esiWages: paise("esi_wages").notNull(),
    esiEmployee: paise("esi_employee").notNull(),
    esiEmployer: paise("esi_employer").notNull(),
    professionalTax: paise("professional_tax").notNull(),
    incomeTax: paise("income_tax").notNull(),
    loans: paise("loans").notNull(),
    otherDeductions: paise("other_deductions").notNull(),
    net: paise("net").notNull(),
    /** Everything the month costs the company for this person. */
    cost: paise("cost").notNull(),
    finished: boolean("finished").notNull().default(false),
    paymentId: uuid("payment_id"),
  },
  (table) => [
    unique("payslips_once").on(table.runId, table.employeeId),
    index("payslips_employee").on(table.employeeId, table.month),
    index("payslips_month").on(table.orgId, table.month),
    check(
      "payslips_net",
      sql`${table.net} = ${table.gross} - ${table.pfEmployee} - ${table.esiEmployee}
        - ${table.professionalTax} - ${table.incomeTax} - ${table.loans} - ${table.otherDeductions}`
    ),
    check(
      "payslips_cost",
      sql`${table.cost} = ${table.gross} - ${table.otherDeductions} + ${table.pfEmployer}
        + ${table.pension} + ${table.insurance} + ${table.pfAdmin} + ${table.esiEmployer}`
    ),
    employeeLink(table),
    foreignKey({
      columns: [table.orgId, table.runId],
      foreignColumns: [payRuns.orgId, payRuns.id],
    }),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.paymentId],
      foreignColumns: [salaryPayments.orgId, salaryPayments.id],
    }),
  ]
)

// ---------- Bank matching ----------

/** One file of a bank that somebody loaded. Its lines are in `bank_lines`. */
export const bankStatements = pgTable(
  "bank_statements",
  {
    id: id(),
    orgId: orgId(),
    accountId: uuid("account_id").notNull(),
    fileName: text("file_name").notNull(),
    loadedBy: uuid("loaded_by")
      .notNull()
      .references(() => users.id),
    loadedAt: moment("loaded_at").notNull().defaultNow(),
  },
  (table) => [
    unique("bank_statements_org_id").on(table.orgId, table.id),
    index("bank_statements_account").on(table.orgId, table.accountId),
    foreignKey({
      columns: [table.orgId, table.accountId],
      foreignColumns: [accounts.orgId, accounts.id],
    }),
  ]
)

/** Lines of the bank and entries of the books that belong together. Their totals are equal. */
export const bankMatches = pgTable(
  "bank_matches",
  {
    id: id(),
    orgId: orgId(),
    accountId: uuid("account_id").notNull(),
    /** The last day of anything in it. Up to the day before, the two sides still differed. */
    completeOn: date("complete_on", { mode: "string" }).notNull(),
    matchedBy: uuid("matched_by")
      .notNull()
      .references(() => users.id),
    matchedAt: moment("matched_at").notNull().defaultNow(),
  },
  (table) => [
    unique("bank_matches_org_id").on(table.orgId, table.id),
    index("bank_matches_list").on(
      table.orgId,
      table.accountId,
      table.completeOn,
      table.id
    ),
    foreignKey({
      columns: [table.orgId, table.accountId],
      foreignColumns: [accounts.orgId, accounts.id],
    }),
  ]
)

/** What the bank says happened. Only the match and the journal written for a line ever change. */
export const bankLines = pgTable(
  "bank_lines",
  {
    id: id(),
    orgId: orgId(),
    accountId: uuid("account_id").notNull(),
    statementId: uuid("statement_id").notNull(),
    /** The order at the bank, without gaps. Older files continue below zero. */
    position: integer("position").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    description: text("description").notNull(),
    reference: text("reference").notNull().default(""),
    /** Above zero for money that came in. */
    amount: paise("amount").notNull(),
    /** What the bank says was in the account after this line. */
    balance: paise("balance").notNull(),
    matchId: uuid("match_id"),
    /** The journal somebody wrote for this line. It may still wait for approval. */
    journalId: uuid("journal_id"),
  },
  (table) => [
    unique("bank_lines_position").on(table.orgId, table.accountId, table.position),
    index("bank_lines_day").on(table.orgId, table.accountId, table.date),
    index("bank_lines_open")
      .on(table.orgId, table.accountId, table.position)
      .where(sql`${table.matchId} is null`),
    index("bank_lines_match").on(table.orgId, table.matchId),
    index("bank_lines_statement").on(table.orgId, table.statementId),
    check("bank_lines_amount", sql`${table.amount} <> 0`),
    foreignKey({
      columns: [table.orgId, table.accountId],
      foreignColumns: [accounts.orgId, accounts.id],
    }),
    foreignKey({
      columns: [table.orgId, table.statementId],
      foreignColumns: [bankStatements.orgId, bankStatements.id],
    }),
    foreignKey({
      columns: [table.orgId, table.matchId],
      foreignColumns: [bankMatches.orgId, bankMatches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.journalId],
      foreignColumns: [journals.orgId, journals.id],
    }),
  ]
)

/** The primary key lets a line of the books belong to one match only. */
export const bankMatchEntries = pgTable(
  "bank_match_entries",
  {
    orgId: orgId(),
    matchId: uuid("match_id").notNull(),
    entryId: uuid("entry_id").notNull(),
    lineNumber: smallint("line_number").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.entryId, table.lineNumber] }),
    index("bank_match_entries_match").on(table.orgId, table.matchId),
    foreignKey({
      columns: [table.orgId, table.matchId],
      foreignColumns: [bankMatches.orgId, bankMatches.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.orgId, table.entryId],
      foreignColumns: [journalEntries.orgId, journalEntries.id],
    }),
    foreignKey({
      columns: [table.entryId, table.lineNumber],
      foreignColumns: [journalLines.entryId, journalLines.lineNumber],
    }),
  ]
)

/** Tax held back from vendors in one month, paid to the government with one challan. */
/** Things used for years, such as machines. The figures say how each one loses its value. */
export const assets = pgTable(
  "assets",
  {
    id: id(),
    orgId: orgId(),
    branchId: uuid("branch_id").notNull(),
    /** Where its cost stands in the books. */
    accountId: uuid("account_id").notNull(),
    name: text("name").notNull(),
    number: text("number").notNull().default(""),
    note: text("note").notNull().default(""),
    usedFrom: date("used_from", { mode: "string" }).notNull(),
    cost: paise("cost").notNull(),
    residual: paise("residual").notNull().default(0),
    method: text("method", { enum: METHODS }).notNull(),
    lifeMonths: integer("life_months"),
    /** Hundredths of a percent a year. */
    rate: integer("rate"),
    /** Written off before Bizora, and until when. */
    opening: paise("opening").notNull().default(0),
    openingOn: date("opening_on", { mode: "string" }),
    goneOn: date("gone_on", { mode: "string" }),
    goneHow: text("gone_how", { enum: LEAVING }),
    gonePrice: paise("gone_price"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    unique("assets_org_id").on(table.orgId, table.id),
    index("assets_name").on(table.orgId, table.name, table.id),
    index("assets_branch").on(table.orgId, table.branchId),
    check(
      "assets_figures",
      sql`${table.cost} > 0 and ${table.residual} >= 0 and ${table.opening} >= 0
        and ${table.residual} + ${table.opening} <= ${table.cost}`
    ),
    check(
      "assets_method",
      sql`(${table.method} = 'straight' and ${table.lifeMonths} > 0)
        or (${table.method} = 'reducing' and ${table.rate} between 1 and 10000)`
    ),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.accountId],
      foreignColumns: [accounts.orgId, accounts.id],
    }),
  ]
)

/** One entry of depreciation for a branch, or of one asset that left. */
export const assetRuns = pgTable(
  "asset_runs",
  {
    id: id(),
    orgId: orgId(),
    branchId: uuid("branch_id").notNull(),
    /** Everything is written off until the end of this day. */
    through: date("through", { mode: "string" }).notNull(),
    leaving: boolean("leaving").notNull(),
    amount: paise("amount").notNull(),
    entryId: uuid("entry_id").notNull(),
    cancelledAt: moment("cancelled_at"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    unique("asset_runs_org_id").on(table.orgId, table.id),
    index("asset_runs_through").on(table.orgId, table.through),
    check("asset_runs_amount", sql`${table.amount} >= 0`),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.entryId],
      foreignColumns: [journalEntries.orgId, journalEntries.id],
    }),
  ]
)

export const assetRunLines = pgTable(
  "asset_run_lines",
  {
    orgId: orgId(),
    runId: uuid("run_id").notNull(),
    assetId: uuid("asset_id").notNull(),
    amount: paise("amount").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.assetId] }),
    index("asset_run_lines_asset").on(table.assetId),
    check("asset_run_lines_amount", sql`${table.amount} >= 0`),
    foreignKey({
      columns: [table.orgId, table.runId],
      foreignColumns: [assetRuns.orgId, assetRuns.id],
    }),
    foreignKey({
      columns: [table.orgId, table.assetId],
      foreignColumns: [assets.orgId, assets.id],
    }),
  ]
)

/** A sale over the counter: its invoice and the money for it, made together. */
export const counterSales = pgTable(
  "counter_sales",
  {
    /** Made by the screen, so that the same sale is never written twice. */
    id: uuid("id").primaryKey(),
    orgId: orgId(),
    branchId: uuid("branch_id").notNull(),
    documentId: uuid("document_id").notNull(),
    paymentId: uuid("payment_id").notNull(),
    mode: text("mode", { enum: PAY_MODES }).notNull(),
    date: date("date", { mode: "string" }).notNull(),
    /** What the customer paid. Cash is rounded to the nearest rupee. */
    payable: paise("payable").notNull(),
    /** The notes that they handed over. */
    given: bigint("given", { mode: "number" }),
    roundingEntryId: uuid("rounding_entry_id"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    index("counter_sales_day").on(table.orgId, table.date),
    index("counter_sales_payment").on(table.paymentId),
    check(
      "counter_sales_amount",
      sql`${table.payable} > 0 and (${table.given} is null or ${table.given} >= ${table.payable})`
    ),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.documentId],
      foreignColumns: [documents.orgId, documents.id],
    }),
    foreignKey({
      columns: [table.orgId, table.paymentId],
      foreignColumns: [payments.orgId, payments.id],
    }),
    foreignKey({
      columns: [table.orgId, table.roundingEntryId],
      foreignColumns: [journalEntries.orgId, journalEntries.id],
    }),
  ]
)

/** Freight and the like, moved from an expense to the cost of the goods on a bill. */
export const extraCosts = pgTable(
  "extra_costs",
  {
    id: id(),
    orgId: orgId(),
    branchId: uuid("branch_id").notNull(),
    /** The bill of the goods. */
    documentId: uuid("document_id").notNull(),
    /** Where it was written down first: a line of a bill, or an expense. */
    sourceLineId: uuid("source_line_id"),
    expenseId: uuid("expense_id"),
    accountId: uuid("account_id").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    amount: paise("amount").notNull(),
    parts: jsonb("parts").$type<ExtraCostPart[]>().notNull(),
    entryId: uuid("entry_id").notNull(),
    cancelledAt: moment("cancelled_at"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    index("extra_costs_document").on(table.documentId),
    index("extra_costs_line").on(table.sourceLineId),
    index("extra_costs_expense").on(table.expenseId),
    check("extra_costs_amount", sql`${table.amount} > 0`),
    check(
      "extra_costs_source",
      sql`num_nonnulls(${table.sourceLineId}, ${table.expenseId}) = 1`
    ),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.documentId],
      foreignColumns: [documents.orgId, documents.id],
    }),
    foreignKey({
      columns: [table.orgId, table.sourceLineId],
      foreignColumns: [documentLines.orgId, documentLines.id],
    }),
    foreignKey({
      columns: [table.orgId, table.expenseId],
      foreignColumns: [expenses.orgId, expenses.id],
    }),
    foreignKey({
      columns: [table.orgId, table.accountId],
      foreignColumns: [accounts.orgId, accounts.id],
    }),
    foreignKey({
      columns: [table.orgId, table.entryId],
      foreignColumns: [journalEntries.orgId, journalEntries.id],
    }),
  ]
)

export const tdsPayments = pgTable(
  "tds_payments",
  {
    id: id(),
    orgId: orgId(),
    /** Whose bank paid. */
    branchId: uuid("branch_id").notNull(),
    /** The month of the bills, such as "2026-12". */
    month: text("month").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    amount: paise("amount").notNull(),
    /** How much of it was held back in which branch. */
    parts: jsonb("parts").$type<{ branchId: string; amount: number }[]>().notNull(),
    accountId: uuid("account_id").notNull(),
    bsrCode: text("bsr_code").notNull(),
    challan: text("challan").notNull(),
    entryId: uuid("entry_id").notNull(),
    cancelledAt: moment("cancelled_at"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    index("tds_payments_month").on(table.orgId, table.month),
    check("tds_payments_amount", sql`${table.amount} > 0`),
    foreignKey({
      columns: [table.orgId, table.branchId],
      foreignColumns: [branches.orgId, branches.id],
    }),
    foreignKey({
      columns: [table.orgId, table.entryId],
      foreignColumns: [journalEntries.orgId, journalEntries.id],
    }),
  ]
)

// ---------- Chat ----------

/** So that a mistake in the app can never save a readable text. */
const isSealed = (column: AnyPgColumn) =>
  sql`${column} ~ '^[A-Za-z0-9+/]+={0,2}$' and length(${column}) >= 100`

// Messages are encrypted on the device of who writes them. The server cannot read `sealed`.

/** The public keys of a person in one organisation. Each new device of theirs makes new ones. */
export const chatPersonKeys = pgTable(
  "chat_person_keys",
  {
    id: id(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organisations.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    exchangeKey: text("exchange_key").notNull(),
    signingKey: text("signing_key").notNull(),
    createdAt: createdAt(),
    /** Old ones stay, because they show who wrote the old messages. */
    replacedAt: moment("replaced_at"),
  },
  (table) => [
    uniqueIndex("chat_person_keys_one_now")
      .on(table.orgId, table.userId)
      .where(sql`${table.replacedAt} is null`),
    unique("chat_person_keys_whose").on(table.orgId, table.userId, table.id),
  ]
)

/**
 * A browser in which a person chats. Its private key never leaves it. A PIN is kept as one more
 * device, whose private key is in `chatPins`.
 */
export const chatDevices = pgTable(
  "chat_devices",
  {
    /** Made by the device, because it seals for itself before it is known here. */
    id: uuid("id").primaryKey(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organisations.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    exchangeKey: text("exchange_key").notNull(),
    name: text("name").notNull(),
    isPin: boolean("is_pin").notNull().default(false),
    createdAt: createdAt(),
    seenAt: moment("seen_at").notNull().defaultNow(),
    removedAt: moment("removed_at"),
  },
  (table) => [
    unique("chat_devices_whose").on(table.orgId, table.userId, table.id),
    uniqueIndex("chat_devices_one_pin")
      .on(table.orgId, table.userId)
      .where(sql`${table.isPin} and ${table.removedAt} is null`),
    check("chat_devices_key", sql`length(${table.exchangeKey}) = 88`),
  ]
)

/** The private keys of a person, sealed for one of their devices. */
export const chatDeviceKeys = pgTable(
  "chat_device_keys",
  {
    orgId: uuid("org_id").notNull(),
    userId: uuid("user_id").notNull(),
    keysId: uuid("keys_id").notNull(),
    deviceId: uuid("device_id").notNull(),
    sealed: text("sealed").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.deviceId, table.keysId] }),
    // The keys and the device are of the same person, whatever a query says.
    foreignKey({
      columns: [table.orgId, table.userId, table.keysId],
      foreignColumns: [chatPersonKeys.orgId, chatPersonKeys.userId, chatPersonKeys.id],
    }),
    foreignKey({
      columns: [table.orgId, table.userId, table.deviceId],
      foreignColumns: [chatDevices.orgId, chatDevices.userId, chatDevices.id],
    }),
    check("chat_device_keys_sealed", isSealed(table.sealed)),
  ]
)

/** Only of people who chose one. It locks the chat, and brings old messages to a new device. */
export const chatPins = pgTable(
  "chat_pins",
  {
    deviceId: uuid("device_id").primaryKey(),
    orgId: uuid("org_id").notNull(),
    userId: uuid("user_id").notNull(),
    salt: text("salt").notNull(),
    proofHash: bytes("proof_hash").notNull(),
    sealed: bytes("sealed").notNull(),
    /** Asks for the PIN whenever the chat is opened. */
    locksAll: boolean("locks_all").notNull().default(false),
  },
  (table) => [
    foreignKey({
      columns: [table.orgId, table.userId, table.deviceId],
      foreignColumns: [chatDevices.orgId, chatDevices.userId, chatDevices.id],
    }),
  ]
)

/** Of before, when everybody had a PIN. Nothing is written here any more. The keys, locked with it. Only the person themselves reaches the row. */
export const chatBackups = pgTable("chat_backups", {
  keysId: uuid("keys_id")
    .primaryKey()
    .references(() => chatPersonKeys.id),
  orgId: uuid("org_id").notNull(),
  userId: uuid("user_id").notNull(),
  salt: text("salt").notNull(),
  proofHash: bytes("proof_hash").notNull(),
  sealed: bytes("sealed").notNull(),
})

/** The key that lets the super admin open any chat. The private half is sealed for their keys. */
export const chatAdminKeys = pgTable(
  "chat_admin_keys",
  {
    id: id(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organisations.id),
    exchangeKey: text("exchange_key").notNull(),
    salt: text("salt").notNull().default(""),
    backup: text("backup").notNull(),
    /** For which keys of the owner it is sealed. Empty for one of before, which had a phrase. */
    ownerKeysId: uuid("owner_keys_id").references(() => chatPersonKeys.id),
    madeBy: uuid("made_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    replacedAt: moment("replaced_at"),
  },
  (table) => [
    uniqueIndex("chat_admin_keys_one_now")
      .on(table.orgId)
      .where(sql`${table.replacedAt} is null`),
  ]
)

export const chats = pgTable(
  "chats",
  {
    id: id(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organisations.id),
    /**
     * "place" is the group of a branch or a department, "channel" the announcements of the company,
     * and "status" what one person shows to everybody for a day.
     */
    kind: text("kind", {
      enum: ["direct", "group", "place", "channel", "status", "meeting"],
    }).notNull(),
    /** The branch, department, organisation or person that such a chat belongs to. */
    source: uuid("source"),
    syncedAt: moment("synced_at"),
    closedAt: moment("closed_at"),
    /** Both people of a direct chat in a fixed order, so that there is only one for them. */
    pair: text("pair"),
    /** Only of a group. The server can read it, unlike the messages. */
    name: text("name").notNull().default(""),
    createdAt: createdAt(),
    lastMessageId: uuid("last_message_id"),
  },
  (table) => [
    unique("chats_org_id").on(table.orgId, table.id),
    uniqueIndex("chats_pair").on(table.orgId, table.pair),
    uniqueIndex("chats_source").on(table.orgId, table.kind, table.source),
    check(
      "chats_direct_has_pair",
      sql`(${table.kind} = 'direct') = (${table.pair} is not null)`
    ),
  ]
)

export const chatMembers = pgTable(
  "chat_members",
  {
    orgId: uuid("org_id").notNull(),
    chatId: uuid("chat_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    joinedAt: moment("joined_at").notNull().defaultNow(),
    /** The last message that reached a device of theirs, and the last one they looked at. */
    deliveredTo: uuid("delivered_to"),
    readTo: uuid("read_to"),
    /** May change the group and who is in it. */
    isAdmin: boolean("is_admin").notNull().default(false),
    pinnedAt: moment("pinned_at"),
    muted: boolean("muted").notNull().default(false),
    /** The person wants to be asked for their PIN before this chat opens. */
    locked: boolean("locked").notNull().default(false),
  },
  (table) => [
    primaryKey({ columns: [table.chatId, table.userId] }),
    index("chat_members_user").on(table.orgId, table.userId),
    foreignKey({
      columns: [table.orgId, table.chatId],
      foreignColumns: [chats.orgId, chats.id],
    }),
  ]
)

/** One version of the key of a chat, sealed for the super admin. */
export const chatKeys = pgTable(
  "chat_keys",
  {
    orgId: uuid("org_id").notNull(),
    chatId: uuid("chat_id").notNull(),
    version: integer("version").notNull(),
    madeBy: uuid("made_by")
      .notNull()
      .references(() => chatPersonKeys.id),
    adminKeyId: uuid("admin_key_id")
      .notNull()
      .references(() => chatAdminKeys.id),
    adminSealed: text("admin_sealed").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.chatId, table.version] }),
    foreignKey({
      columns: [table.orgId, table.chatId],
      foreignColumns: [chats.orgId, chats.id],
    }),
  ]
)

/** The same version, sealed for one person. */
export const chatKeyCopies = pgTable(
  "chat_key_copies",
  {
    orgId: uuid("org_id").notNull(),
    chatId: uuid("chat_id").notNull(),
    version: integer("version").notNull(),
    keysId: uuid("keys_id")
      .notNull()
      .references(() => chatPersonKeys.id),
    sealed: text("sealed").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.chatId, table.version, table.keysId] }),
    check("chat_key_copies_sealed", isSealed(table.sealed)),
    foreignKey({
      columns: [table.chatId, table.version],
      foreignColumns: [chatKeys.chatId, chatKeys.version],
    }),
  ]
)

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    chatId: uuid("chat_id").notNull(),
    version: integer("version"),
    senderId: uuid("sender_id")
      .notNull()
      .references(() => users.id),
    senderKeysId: uuid("sender_keys_id").references(() => chatPersonKeys.id),
    /** Made by the device, so that sending again after a lost answer does not send twice. */
    clientId: uuid("client_id").notNull(),
    /** Empty once deleted, and for a note. */
    sealed: text("sealed"),
    /** What happened to a group, such as who was added. Written by the database, never by a page. */
    note: jsonb("note").$type<ChatNote>(),
    sentAt: moment("sent_at").notNull().defaultNow(),
    editedAt: moment("edited_at"),
    deletedAt: moment("deleted_at"),
  },
  (table) => [
    check(
      "chat_messages_note_or_text",
      sql`(${table.note} is null) = (${table.version} is not null and ${table.senderKeysId} is not null)`
    ),
    check("chat_messages_sealed", isSealed(table.sealed)),
    unique("chat_messages_once").on(table.chatId, table.clientId),
    index("chat_messages_chat").on(table.chatId, table.id),
    foreignKey({
      columns: [table.orgId, table.chatId],
      foreignColumns: [chats.orgId, chats.id],
    }),
    foreignKey({
      columns: [table.chatId, table.version],
      foreignColumns: [chatKeys.chatId, chatKeys.version],
    }),
  ]
)

export const chatSeen = pgTable(
  "chat_seen",
  {
    orgId: uuid("org_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    seenAt: moment("seen_at").notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.userId] })]
)

/** Which words are not wanted. Without a row the starting list of the app counts. */
export const chatWordRules = pgTable("chat_word_rules", {
  orgId: uuid("org_id")
    .primaryKey()
    .references(() => organisations.id),
  isOn: boolean("is_on").notNull(),
  usesStarter: boolean("uses_starter").notNull(),
  words: text("words").array().notNull(),
})

/**
 * A message that somebody showed to the owner, as it was then. It is as sealed as it was: the
 * device of the owner opens it, and sees from the signature that the author really wrote it.
 */
export const chatReports = pgTable(
  "chat_reports",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    chatId: uuid("chat_id").notNull(),
    messageId: uuid("message_id").notNull(),
    reportedBy: uuid("reported_by")
      .notNull()
      .references(() => users.id),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id),
    reason: text("reason", { enum: REPORT_REASONS }).notNull(),
    version: integer("version").notNull(),
    senderKeysId: uuid("sender_keys_id").notNull(),
    clientId: uuid("client_id").notNull(),
    sentAt: moment("sent_at").notNull(),
    /** Erased once the owner is done with it. */
    sealed: text("sealed"),
    createdAt: createdAt(),
    doneAt: moment("done_at"),
  },
  (table) => [
    unique("chat_reports_once").on(table.messageId, table.reportedBy),
    index("chat_reports_open")
      .on(table.orgId)
      .where(sql`${table.doneAt} is null`),
    foreignKey({
      columns: [table.orgId, table.chatId],
      foreignColumns: [chats.orgId, chats.id],
    }),
    check("chat_reports_sealed", isSealed(table.sealed)),
  ]
)

/** Who may only read for a while. */
export const chatStops = pgTable(
  "chat_stops",
  {
    orgId: uuid("org_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    until: moment("until").notNull(),
    stoppedBy: uuid("stopped_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.userId] })]
)

/** Each time the super admin opened a chat, and why. It is open for half an hour. Add-only. */
export const chatOpenings = pgTable(
  "chat_openings",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    chatId: uuid("chat_id").notNull(),
    openedBy: uuid("opened_by")
      .notNull()
      .references(() => users.id),
    reason: text("reason").notNull(),
    openedAt: moment("opened_at").notNull().defaultNow(),
  },
  (table) => [
    index("chat_openings_person").on(table.openedBy, table.chatId),
    foreignKey({
      columns: [table.orgId, table.chatId],
      foreignColumns: [chats.orgId, chats.id],
    }),
  ]
)

/** A file on the relay. Its name and type are not here: they are inside the encrypted message. */
export const chatFiles = pgTable(
  "chat_files",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    chatId: uuid("chat_id").notNull(),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => users.id),
    /** Empty while it is being sent. What stays so for a day is erased. */
    messageId: uuid("message_id").references(() => chatMessages.id),
    bytes: integer("bytes").notNull(),
    createdAt: createdAt(),
    erasedAt: moment("erased_at"),
  },
  (table) => [
    index("chat_files_message").on(table.messageId),
    index("chat_files_kept")
      .on(table.orgId)
      .where(sql`${table.erasedAt} is null`),
    foreignKey({
      columns: [table.orgId, table.chatId],
      foreignColumns: [chats.orgId, chats.id],
    }),
  ]
)

/** When a chat of the kind "meeting" takes place. Who is invited, are its members. */
export const chatMeetings = pgTable(
  "chat_meetings",
  {
    chatId: uuid("chat_id").primaryKey(),
    orgId: uuid("org_id").notNull(),
    startsAt: moment("starts_at").notNull(),
    minutes: integer("minutes").notNull(),
    /** Anybody in the company who has the link may come in. */
    isOpen: boolean("is_open").notNull(),
    cancelledAt: moment("cancelled_at"),
    remindedAt: moment("reminded_at"),
    /** The start for which the relay was asked to wake the app. */
    wokenFor: moment("woken_for"),
  },
  (table) => [
    index("chat_meetings_next")
      .on(table.startsAt)
      .where(sql`${table.remindedAt} is null and ${table.cancelledAt} is null`),
    foreignKey({
      columns: [table.orgId, table.chatId],
      foreignColumns: [chats.orgId, chats.id],
    }),
  ]
)

/** A call that several people can join. Who is in it now, only LiveKit knows. */
export const chatRooms = pgTable(
  "chat_rooms",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    chatId: uuid("chat_id").notNull(),
    startedBy: uuid("started_by")
      .notNull()
      .references(() => users.id),
    startedAt: moment("started_at").notNull().defaultNow(),
  },
  (table) => [
    index("chat_rooms_chat").on(table.chatId, table.id),
    foreignKey({
      columns: [table.orgId, table.chatId],
      foreignColumns: [chats.orgId, chats.id],
    }),
  ]
)

/** One reaction of a person to a message, encrypted like the message. */
export const chatReactions = pgTable(
  "chat_reactions",
  {
    orgId: uuid("org_id").notNull(),
    chatId: uuid("chat_id").notNull(),
    messageId: uuid("message_id")
      .notNull()
      .references(() => chatMessages.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    keysId: uuid("keys_id")
      .notNull()
      .references(() => chatPersonKeys.id),
    version: integer("version").notNull(),
    sealed: text("sealed").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.messageId, table.userId] }),
    check("chat_reactions_sealed", isSealed(table.sealed)),
    foreignKey({
      columns: [table.chatId, table.version],
      foreignColumns: [chatKeys.chatId, chatKeys.version],
    }),
  ]
)

/** What people show of themselves to the team. */
export const chatProfiles = pgTable(
  "chat_profiles",
  {
    orgId: uuid("org_id")
      .notNull()
      .references(() => organisations.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    about: text("about").notNull().default(""),
    /** Encrypted with the key of the server. The version is part of its address. */
    photo: bytes("photo"),
    photoVersion: uuid("photo_version"),
    availability: text("availability", { enum: AVAILABILITIES }).notNull().default(""),
    /** From then on it counts as empty again. */
    availableAgain: moment("available_again"),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.userId] })]
)

// ---------- Notifications ----------

/** A browser that shows notifications while the app is closed. Only functions reach this table. */
export const pushDevices = pgTable(
  "push_devices",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Signing out of this session, here or from another device, ends the notifications too. */
    sessionId: uuid("session_id").notNull(),
    endpoint: text("endpoint").notNull().unique(),
    publicKey: text("public_key").notNull(),
    secret: text("secret").notNull(),
    savedAt: moment("saved_at").notNull().defaultNow(),
  },
  (table) => [index("push_devices_user").on(table.userId)]
)

/** Waits a moment until it is sent. It says who wrote, never what. */
export const pushNotices = pgTable("push_notices", {
  id: id(),
  orgId: uuid("org_id").notNull(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  /** A newer one with the same tag takes the place of the older one on the screen. */
  tag: text("tag").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  path: text("path").notNull(),
  /** The number on the icon of the app. */
  badge: integer("badge").notNull(),
  createdAt: createdAt(),
})
