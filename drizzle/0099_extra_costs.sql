CREATE TABLE "extra_costs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"source_line_id" uuid,
	"expense_id" uuid,
	"account_id" uuid NOT NULL,
	"date" date NOT NULL,
	"amount" bigint NOT NULL,
	"parts" jsonb NOT NULL,
	"entry_id" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "extra_costs_amount" CHECK ("extra_costs"."amount" > 0),
	CONSTRAINT "extra_costs_source" CHECK (num_nonnulls("extra_costs"."source_line_id", "extra_costs"."expense_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "extra_costs" ADD CONSTRAINT "extra_costs_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extra_costs" ADD CONSTRAINT "extra_costs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extra_costs" ADD CONSTRAINT "extra_costs_org_id_branch_id_branches_org_id_id_fk" FOREIGN KEY ("org_id","branch_id") REFERENCES "public"."branches"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extra_costs" ADD CONSTRAINT "extra_costs_org_id_document_id_documents_org_id_id_fk" FOREIGN KEY ("org_id","document_id") REFERENCES "public"."documents"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extra_costs" ADD CONSTRAINT "extra_costs_org_id_source_line_id_document_lines_org_id_id_fk" FOREIGN KEY ("org_id","source_line_id") REFERENCES "public"."document_lines"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extra_costs" ADD CONSTRAINT "extra_costs_org_id_expense_id_expenses_org_id_id_fk" FOREIGN KEY ("org_id","expense_id") REFERENCES "public"."expenses"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extra_costs" ADD CONSTRAINT "extra_costs_org_id_account_id_accounts_org_id_id_fk" FOREIGN KEY ("org_id","account_id") REFERENCES "public"."accounts"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extra_costs" ADD CONSTRAINT "extra_costs_org_id_entry_id_journal_entries_org_id_id_fk" FOREIGN KEY ("org_id","entry_id") REFERENCES "public"."journal_entries"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "extra_costs_document" ON "extra_costs" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "extra_costs_line" ON "extra_costs" USING btree ("source_line_id");--> statement-breakpoint
CREATE INDEX "extra_costs_expense" ON "extra_costs" USING btree ("expense_id");--> statement-breakpoint
-- What is in the cost of goods can only be taken back, never changed.
alter table extra_costs enable row level security;--> statement-breakpoint
grant select, insert on extra_costs to keel_app;--> statement-breakpoint
grant update (cancelled_at) on extra_costs to keel_app;--> statement-breakpoint
create policy app_extra_costs on extra_costs to keel_app
  using (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])))
  with check (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])));
