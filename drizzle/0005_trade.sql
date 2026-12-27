CREATE TABLE "branch_stock" (
	"org_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"quantity" bigint NOT NULL,
	"value" bigint NOT NULL,
	CONSTRAINT "branch_stock_branch_id_item_id_pk" PRIMARY KEY("branch_id","item_id"),
	CONSTRAINT "branch_stock_not_negative" CHECK ("branch_stock"."quantity" >= 0 and "branch_stock"."value" >= 0 and ("branch_stock"."quantity" > 0 or "branch_stock"."value" = 0))
);
--> statement-breakpoint
CREATE TABLE "contacts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"is_customer" boolean NOT NULL,
	"is_vendor" boolean NOT NULL,
	"gstin" text,
	"state_code" text NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"terms_days" smallint DEFAULT 30 NOT NULL,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contacts_org_id" UNIQUE("org_id","id"),
	CONSTRAINT "contacts_role" CHECK ("contacts"."is_customer" or "contacts"."is_vendor")
);
--> statement-breakpoint
CREATE TABLE "document_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"line_number" smallint NOT NULL,
	"item_id" uuid,
	"account_id" uuid,
	"description" text NOT NULL,
	"hsn" text DEFAULT '' NOT NULL,
	"unit" text DEFAULT '' NOT NULL,
	"quantity" bigint NOT NULL,
	"rate" bigint NOT NULL,
	"discount" integer DEFAULT 0 NOT NULL,
	"gst_rate" integer NOT NULL,
	"taxable" bigint NOT NULL,
	"cgst" bigint NOT NULL,
	"sgst" bigint NOT NULL,
	"igst" bigint NOT NULL,
	"cost" bigint DEFAULT 0 NOT NULL,
	"source_line_id" uuid,
	CONSTRAINT "document_lines_org_id" UNIQUE("org_id","id"),
	CONSTRAINT "document_lines_order" UNIQUE("document_id","line_number"),
	CONSTRAINT "document_lines_quantity" CHECK ("document_lines"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"number" text,
	"reference" text DEFAULT '' NOT NULL,
	"contact_id" uuid NOT NULL,
	"date" date NOT NULL,
	"due_date" date NOT NULL,
	"place_of_supply" text NOT NULL,
	"reverse_charge" boolean DEFAULT false NOT NULL,
	"returns_stock" boolean DEFAULT false NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"taxable" bigint NOT NULL,
	"cgst" bigint NOT NULL,
	"sgst" bigint NOT NULL,
	"igst" bigint NOT NULL,
	"total" bigint NOT NULL,
	"settled" bigint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"source_id" uuid,
	"seller" jsonb,
	"buyer" jsonb,
	"entry_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "documents_org_id" UNIQUE("org_id","id"),
	CONSTRAINT "documents_org_number" UNIQUE("org_id","kind","number"),
	CONSTRAINT "documents_settled" CHECK ("documents"."settled" between 0 and "documents"."total")
);
--> statement-breakpoint
CREATE TABLE "item_gst_rates" (
	"org_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"rate" integer NOT NULL,
	CONSTRAINT "item_gst_rates_item_id_starts_on_pk" PRIMARY KEY("item_id","starts_on")
);
--> statement-breakpoint
CREATE TABLE "items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"unit" text NOT NULL,
	"hsn" text NOT NULL,
	"sale_rate" bigint DEFAULT 0 NOT NULL,
	"purchase_rate" bigint DEFAULT 0 NOT NULL,
	"tracks_stock" boolean NOT NULL,
	"reorder_level" bigint DEFAULT 0 NOT NULL,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "items_org_id" UNIQUE("org_id","id"),
	CONSTRAINT "items_org_code" UNIQUE("org_id","code")
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"number" text,
	"contact_id" uuid NOT NULL,
	"date" date NOT NULL,
	"amount" bigint NOT NULL,
	"used" bigint DEFAULT 0 NOT NULL,
	"account_id" uuid NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"plan" jsonb NOT NULL,
	"status" text NOT NULL,
	"entry_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_org_id" UNIQUE("org_id","id"),
	CONSTRAINT "payments_org_number" UNIQUE("org_id","kind","number"),
	CONSTRAINT "payments_amount" CHECK ("payments"."amount" > 0 and "payments"."used" between 0 and "payments"."amount")
);
--> statement-breakpoint
CREATE TABLE "settlements" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"payment_id" uuid,
	"note_id" uuid,
	"amount" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"undone_at" timestamp with time zone,
	CONSTRAINT "settlements_amount" CHECK ("settlements"."amount" > 0),
	CONSTRAINT "settlements_from" CHECK (("settlements"."payment_id" is null) <> ("settlements"."note_id" is null))
);
--> statement-breakpoint
CREATE TABLE "stock_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"number" text,
	"date" date NOT NULL,
	"reason" text NOT NULL,
	"account_id" uuid NOT NULL,
	"lines" jsonb NOT NULL,
	"amount" bigint NOT NULL,
	"status" text NOT NULL,
	"entry_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stock_movements" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"date" date NOT NULL,
	"quantity" bigint NOT NULL,
	"value" bigint NOT NULL,
	"quantity_after" bigint NOT NULL,
	"value_after" bigint NOT NULL,
	"source_type" text NOT NULL,
	"source_id" uuid NOT NULL,
	"label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stock_transfers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"from_branch_id" uuid NOT NULL,
	"to_branch_id" uuid NOT NULL,
	"number" text NOT NULL,
	"is_tax_invoice" boolean NOT NULL,
	"date" date NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"lines" jsonb NOT NULL,
	"value" bigint NOT NULL,
	"tax" bigint NOT NULL,
	"status" text DEFAULT 'sent' NOT NULL,
	"sent_entry_id" uuid NOT NULL,
	"received_on" date,
	"received_by" uuid,
	"received_entry_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_transfers_number" UNIQUE("org_id","number"),
	CONSTRAINT "stock_transfers_two_branches" CHECK ("stock_transfers"."from_branch_id" <> "stock_transfers"."to_branch_id")
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "holds_money" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "address" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "branch_stock" ADD CONSTRAINT "branch_stock_org_id_branch_id_branches_org_id_id_fk" FOREIGN KEY ("org_id","branch_id") REFERENCES "public"."branches"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_stock" ADD CONSTRAINT "branch_stock_org_id_item_id_items_org_id_id_fk" FOREIGN KEY ("org_id","item_id") REFERENCES "public"."items"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_org_id_document_id_documents_org_id_id_fk" FOREIGN KEY ("org_id","document_id") REFERENCES "public"."documents"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_org_id_item_id_items_org_id_id_fk" FOREIGN KEY ("org_id","item_id") REFERENCES "public"."items"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_org_id_account_id_accounts_org_id_id_fk" FOREIGN KEY ("org_id","account_id") REFERENCES "public"."accounts"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_org_id_source_line_id_document_lines_org_id_id_fk" FOREIGN KEY ("org_id","source_line_id") REFERENCES "public"."document_lines"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_org_id_branch_id_branches_org_id_id_fk" FOREIGN KEY ("org_id","branch_id") REFERENCES "public"."branches"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_org_id_contact_id_contacts_org_id_id_fk" FOREIGN KEY ("org_id","contact_id") REFERENCES "public"."contacts"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_org_id_source_id_documents_org_id_id_fk" FOREIGN KEY ("org_id","source_id") REFERENCES "public"."documents"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_org_id_entry_id_journal_entries_org_id_id_fk" FOREIGN KEY ("org_id","entry_id") REFERENCES "public"."journal_entries"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_gst_rates" ADD CONSTRAINT "item_gst_rates_org_id_item_id_items_org_id_id_fk" FOREIGN KEY ("org_id","item_id") REFERENCES "public"."items"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_org_id_branch_id_branches_org_id_id_fk" FOREIGN KEY ("org_id","branch_id") REFERENCES "public"."branches"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_org_id_contact_id_contacts_org_id_id_fk" FOREIGN KEY ("org_id","contact_id") REFERENCES "public"."contacts"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_org_id_account_id_accounts_org_id_id_fk" FOREIGN KEY ("org_id","account_id") REFERENCES "public"."accounts"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_org_id_entry_id_journal_entries_org_id_id_fk" FOREIGN KEY ("org_id","entry_id") REFERENCES "public"."journal_entries"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_org_id_document_id_documents_org_id_id_fk" FOREIGN KEY ("org_id","document_id") REFERENCES "public"."documents"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_org_id_note_id_documents_org_id_id_fk" FOREIGN KEY ("org_id","note_id") REFERENCES "public"."documents"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_org_id_payment_id_payments_org_id_id_fk" FOREIGN KEY ("org_id","payment_id") REFERENCES "public"."payments"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_org_id_branch_id_branches_org_id_id_fk" FOREIGN KEY ("org_id","branch_id") REFERENCES "public"."branches"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_org_id_account_id_accounts_org_id_id_fk" FOREIGN KEY ("org_id","account_id") REFERENCES "public"."accounts"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_org_id_entry_id_journal_entries_org_id_id_fk" FOREIGN KEY ("org_id","entry_id") REFERENCES "public"."journal_entries"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_org_id_branch_id_branches_org_id_id_fk" FOREIGN KEY ("org_id","branch_id") REFERENCES "public"."branches"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_org_id_item_id_items_org_id_id_fk" FOREIGN KEY ("org_id","item_id") REFERENCES "public"."items"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_received_by_users_id_fk" FOREIGN KEY ("received_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_org_id_from_branch_id_branches_org_id_id_fk" FOREIGN KEY ("org_id","from_branch_id") REFERENCES "public"."branches"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_org_id_to_branch_id_branches_org_id_id_fk" FOREIGN KEY ("org_id","to_branch_id") REFERENCES "public"."branches"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_org_id_sent_entry_id_journal_entries_org_id_id_fk" FOREIGN KEY ("org_id","sent_entry_id") REFERENCES "public"."journal_entries"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_org_id_received_entry_id_journal_entries_org_id_id_fk" FOREIGN KEY ("org_id","received_entry_id") REFERENCES "public"."journal_entries"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "branch_stock_item" ON "branch_stock" USING btree ("org_id","item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "contacts_gstin" ON "contacts" USING btree ("org_id","gstin") WHERE "contacts"."gstin" is not null;--> statement-breakpoint
CREATE INDEX "contacts_name" ON "contacts" USING btree ("org_id","name","id");--> statement-breakpoint
CREATE INDEX "document_lines_item" ON "document_lines" USING btree ("org_id","item_id");--> statement-breakpoint
CREATE INDEX "document_lines_source" ON "document_lines" USING btree ("source_line_id");--> statement-breakpoint
CREATE INDEX "documents_list" ON "documents" USING btree ("org_id","kind","date","id");--> statement-breakpoint
CREATE INDEX "documents_contact" ON "documents" USING btree ("org_id","contact_id","date");--> statement-breakpoint
CREATE INDEX "documents_source" ON "documents" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "documents_due" ON "documents" USING btree ("org_id","due_date") WHERE "documents"."status" = 'open' and "documents"."settled" < "documents"."total";--> statement-breakpoint
CREATE UNIQUE INDEX "documents_vendor_number" ON "documents" USING btree ("org_id","contact_id","reference",(extract(year from ("date" - interval '3 months')))) WHERE "documents"."kind" = 'bill' and "documents"."reference" <> '' and "documents"."status" not in ('cancelled', 'discarded');--> statement-breakpoint
CREATE INDEX "items_name" ON "items" USING btree ("org_id","name","id");--> statement-breakpoint
CREATE INDEX "payments_list" ON "payments" USING btree ("org_id","kind","date","id");--> statement-breakpoint
CREATE INDEX "payments_contact" ON "payments" USING btree ("org_id","contact_id","date");--> statement-breakpoint
CREATE INDEX "settlements_document" ON "settlements" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "settlements_payment" ON "settlements" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "settlements_note" ON "settlements" USING btree ("note_id");--> statement-breakpoint
CREATE INDEX "stock_adjustments_list" ON "stock_adjustments" USING btree ("org_id","date","id");--> statement-breakpoint
CREATE INDEX "stock_movements_item" ON "stock_movements" USING btree ("org_id","item_id","id");--> statement-breakpoint
CREATE INDEX "stock_transfers_list" ON "stock_transfers" USING btree ("org_id","date","id");