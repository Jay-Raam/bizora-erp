CREATE TABLE "tds_payments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"month" text NOT NULL,
	"date" date NOT NULL,
	"amount" bigint NOT NULL,
	"parts" jsonb NOT NULL,
	"account_id" uuid NOT NULL,
	"bsr_code" text NOT NULL,
	"challan" text NOT NULL,
	"entry_id" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tds_payments_amount" CHECK ("tds_payments"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "pan" "bytea";--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "tds_kind" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "tds_kind" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "tds_base" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "tds_rate" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "tds" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tds_payments" ADD CONSTRAINT "tds_payments_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tds_payments" ADD CONSTRAINT "tds_payments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tds_payments" ADD CONSTRAINT "tds_payments_org_id_branch_id_branches_org_id_id_fk" FOREIGN KEY ("org_id","branch_id") REFERENCES "public"."branches"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tds_payments" ADD CONSTRAINT "tds_payments_org_id_entry_id_journal_entries_org_id_id_fk" FOREIGN KEY ("org_id","entry_id") REFERENCES "public"."journal_entries"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tds_payments_month" ON "tds_payments" USING btree ("org_id","month");--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_tds" CHECK ("documents"."tds" between 0 and "documents"."total");