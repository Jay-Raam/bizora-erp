CREATE TABLE "gst_returns" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"gstin" text NOT NULL,
	"form" text NOT NULL,
	"period" text NOT NULL,
	"filed_on" date NOT NULL,
	"reference" text NOT NULL,
	"figures" jsonb NOT NULL,
	"filed_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"undone_at" timestamp with time zone,
	CONSTRAINT "gst_returns_period" CHECK ("gst_returns"."period" ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "vendor_reports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"gstin" text NOT NULL,
	"period" text NOT NULL,
	"kind" text NOT NULL,
	"vendor_gstin" text NOT NULL,
	"vendor_name" text NOT NULL,
	"number" text NOT NULL,
	"date" date NOT NULL,
	"taxable" bigint NOT NULL,
	"cgst" bigint NOT NULL,
	"sgst" bigint NOT NULL,
	"igst" bigint NOT NULL,
	"claimable" boolean NOT NULL
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "cash_flow" text DEFAULT 'operating' NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "tax_period" text;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD COLUMN "tax_period" text;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD COLUMN "received_tax_period" text;--> statement-breakpoint
ALTER TABLE "gst_returns" ADD CONSTRAINT "gst_returns_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gst_returns" ADD CONSTRAINT "gst_returns_filed_by_users_id_fk" FOREIGN KEY ("filed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_reports" ADD CONSTRAINT "vendor_reports_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "gst_returns_once" ON "gst_returns" USING btree ("org_id","gstin","form","period") WHERE "gst_returns"."undone_at" is null;--> statement-breakpoint
CREATE INDEX "vendor_reports_period" ON "vendor_reports" USING btree ("org_id","gstin","period");--> statement-breakpoint
CREATE INDEX "documents_tax_period" ON "documents" USING btree ("org_id","tax_period","kind");--> statement-breakpoint
CREATE INDEX "journal_entries_day" ON "journal_entries" USING btree ("org_id","date","id");--> statement-breakpoint
CREATE INDEX "stock_movements_day" ON "stock_movements" USING btree ("org_id","date");