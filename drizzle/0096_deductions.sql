CREATE TABLE "deductions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"payment_id" uuid,
	"kind" text NOT NULL,
	"date" date NOT NULL,
	"amount" bigint NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"entry_id" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deductions_org_id" UNIQUE("org_id","id"),
	CONSTRAINT "deductions_amount" CHECK ("deductions"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "settlements" DROP CONSTRAINT "settlements_from";--> statement-breakpoint
ALTER TABLE "settlements" ADD COLUMN "deduction_id" uuid;--> statement-breakpoint
ALTER TABLE "deductions" ADD CONSTRAINT "deductions_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deductions" ADD CONSTRAINT "deductions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deductions" ADD CONSTRAINT "deductions_org_id_branch_id_branches_org_id_id_fk" FOREIGN KEY ("org_id","branch_id") REFERENCES "public"."branches"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deductions" ADD CONSTRAINT "deductions_org_id_document_id_documents_org_id_id_fk" FOREIGN KEY ("org_id","document_id") REFERENCES "public"."documents"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deductions" ADD CONSTRAINT "deductions_org_id_payment_id_payments_org_id_id_fk" FOREIGN KEY ("org_id","payment_id") REFERENCES "public"."payments"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deductions" ADD CONSTRAINT "deductions_org_id_entry_id_journal_entries_org_id_id_fk" FOREIGN KEY ("org_id","entry_id") REFERENCES "public"."journal_entries"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deductions_document" ON "deductions" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "deductions_payment" ON "deductions" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "deductions_date" ON "deductions" USING btree ("org_id","kind","date");--> statement-breakpoint
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_org_id_deduction_id_deductions_org_id_id_fk" FOREIGN KEY ("org_id","deduction_id") REFERENCES "public"."deductions"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "settlements_deduction" ON "settlements" USING btree ("deduction_id");--> statement-breakpoint
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_from" CHECK (num_nonnulls("settlements"."payment_id", "settlements"."note_id", "settlements"."deduction_id") = 1);--> statement-breakpoint

-- TDS is claimed back with the income tax, so it waits as something we own. A bad debt is lost.
create or replace function add_trade_accounts(p_org uuid) returns void language sql as $$
  insert into accounts (org_id, code, name, type, system_key) values
    (p_org, '2130', 'GST payable under reverse charge', 'liability', 'reverse_charge'),
    (p_org, '5050', 'Stock differences', 'expense', 'stock_differences')
  on conflict do nothing;
  -- The first code that the organisation has not used itself.
  insert into accounts (org_id, code, name, type, system_key)
    select p_org, n::text, 'Goods received, not billed', 'liability', 'goods_received'
    from generate_series(2140, 2199) n
    where not exists (select 1 from accounts where org_id = p_org and code = n::text)
      and not exists (select 1 from accounts where org_id = p_org and system_key = 'goods_received')
    order by n limit 1
  on conflict do nothing;
  insert into accounts (org_id, code, name, type, system_key)
    select p_org, n::text, 'TDS on bills, payable', 'liability', 'tds_vendors'
    from generate_series(2221, 2299) n
    where not exists (select 1 from accounts where org_id = p_org and code = n::text)
      and not exists (select 1 from accounts where org_id = p_org and system_key = 'tds_vendors')
    order by n limit 1
  on conflict do nothing;
  insert into accounts (org_id, code, name, type, system_key)
    select p_org, n::text, 'Goods sent, not invoiced', 'asset', 'goods_delivered'
    from generate_series(1210, 1299) n
    where not exists (select 1 from accounts where org_id = p_org and code = n::text)
      and not exists (select 1 from accounts where org_id = p_org and system_key = 'goods_delivered')
    order by n limit 1
  on conflict do nothing;
  insert into accounts (org_id, code, name, type, system_key)
    select p_org, n::text, 'Accumulated depreciation', 'asset', 'accumulated_depreciation'
    from generate_series(1590, 1899) n
    where not exists (select 1 from accounts where org_id = p_org and code = n::text)
      and not exists (select 1 from accounts where org_id = p_org and system_key = 'accumulated_depreciation')
    order by n limit 1
  on conflict do nothing;
  insert into accounts (org_id, code, name, type, system_key)
    select p_org, n::text, 'Depreciation', 'expense', 'depreciation'
    from generate_series(5800, 5899) n
    where not exists (select 1 from accounts where org_id = p_org and code = n::text)
      and not exists (select 1 from accounts where org_id = p_org and system_key = 'depreciation')
    order by n limit 1
  on conflict do nothing;
  insert into accounts (org_id, code, name, type, system_key)
    select p_org, n::text, 'Profit or loss on assets', 'income', 'asset_result'
    from generate_series(4200, 4999) n
    where not exists (select 1 from accounts where org_id = p_org and code = n::text)
      and not exists (select 1 from accounts where org_id = p_org and system_key = 'asset_result')
    order by n limit 1
  on conflict do nothing;
  insert into accounts (org_id, code, name, type, system_key)
    select p_org, n::text, 'TDS held back by customers', 'asset', 'tds_receivable'
    from generate_series(1330, 1399) n
    where not exists (select 1 from accounts where org_id = p_org and code = n::text)
      and not exists (select 1 from accounts where org_id = p_org and system_key = 'tds_receivable')
    order by n limit 1
  on conflict do nothing;
  insert into accounts (org_id, code, name, type, system_key)
    select p_org, n::text, 'Bad debts', 'expense', 'bad_debts'
    from generate_series(5850, 5949) n
    where not exists (select 1 from accounts where org_id = p_org and code = n::text)
      and not exists (select 1 from accounts where org_id = p_org and system_key = 'bad_debts')
    order by n limit 1
  on conflict do nothing;
  update accounts set holds_money = true where org_id = p_org and system_key in ('cash', 'bank');
$$;--> statement-breakpoint
select add_trade_accounts(id) from organisations;--> statement-breakpoint

alter table deductions enable row level security;--> statement-breakpoint
grant select, insert on deductions to keel_app;--> statement-breakpoint
grant update (cancelled_at) on deductions to keel_app;--> statement-breakpoint
create policy app_deductions on deductions to keel_app
  using (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])))
  with check (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])));
