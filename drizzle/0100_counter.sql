CREATE TABLE "counter_sales" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"date" date NOT NULL,
	"payable" bigint NOT NULL,
	"given" bigint,
	"rounding_entry_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "counter_sales_amount" CHECK ("counter_sales"."payable" > 0 and ("counter_sales"."given" is null or "counter_sales"."given" >= "counter_sales"."payable"))
);
--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "is_walk_in" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "counter_sales" ADD CONSTRAINT "counter_sales_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "counter_sales" ADD CONSTRAINT "counter_sales_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "counter_sales" ADD CONSTRAINT "counter_sales_org_id_branch_id_branches_org_id_id_fk" FOREIGN KEY ("org_id","branch_id") REFERENCES "public"."branches"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "counter_sales" ADD CONSTRAINT "counter_sales_org_id_document_id_documents_org_id_id_fk" FOREIGN KEY ("org_id","document_id") REFERENCES "public"."documents"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "counter_sales" ADD CONSTRAINT "counter_sales_org_id_payment_id_payments_org_id_id_fk" FOREIGN KEY ("org_id","payment_id") REFERENCES "public"."payments"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "counter_sales" ADD CONSTRAINT "counter_sales_org_id_rounding_entry_id_journal_entries_org_id_id_fk" FOREIGN KEY ("org_id","rounding_entry_id") REFERENCES "public"."journal_entries"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "counter_sales_day" ON "counter_sales" USING btree ("org_id","date");--> statement-breakpoint
CREATE INDEX "counter_sales_payment" ON "counter_sales" USING btree ("payment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "contacts_walk_in" ON "contacts" USING btree ("org_id") WHERE "contacts"."is_walk_in";--> statement-breakpoint
alter table counter_sales enable row level security;--> statement-breakpoint
-- Cancelling goes through its invoice and its payment, so nothing here ever changes.
grant select, insert on counter_sales to keel_app;--> statement-breakpoint
create policy app_counter_sales on counter_sales to keel_app
  using (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])))
  with check (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])));
