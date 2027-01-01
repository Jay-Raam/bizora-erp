CREATE TABLE "batch_stock" (
	"org_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"quantity" bigint NOT NULL,
	CONSTRAINT "batch_stock_branch_id_batch_id_pk" PRIMARY KEY("branch_id","batch_id"),
	CONSTRAINT "batch_stock_not_negative" CHECK ("batch_stock"."quantity" >= 0)
);
--> statement-breakpoint
CREATE TABLE "batches" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"number" text NOT NULL,
	"expires_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "batches_org_id" UNIQUE("org_id","id")
);
--> statement-breakpoint
ALTER TABLE "document_lines" ADD COLUMN "batch" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "document_lines" ADD COLUMN "expires_on" date;--> statement-breakpoint
ALTER TABLE "document_lines" ADD COLUMN "batches" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "tracks_batches" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "batches" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "batch_stock" ADD CONSTRAINT "batch_stock_org_id_branch_id_branches_org_id_id_fk" FOREIGN KEY ("org_id","branch_id") REFERENCES "public"."branches"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "batch_stock" ADD CONSTRAINT "batch_stock_org_id_batch_id_batches_org_id_id_fk" FOREIGN KEY ("org_id","batch_id") REFERENCES "public"."batches"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "batches" ADD CONSTRAINT "batches_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "batches" ADD CONSTRAINT "batches_org_id_item_id_items_org_id_id_fk" FOREIGN KEY ("org_id","item_id") REFERENCES "public"."items"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "batch_stock_batch" ON "batch_stock" USING btree ("org_id","batch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "batches_number" ON "batches" USING btree ("item_id",lower("number"));--> statement-breakpoint
grant update (tracks_batches) on items to keel_app;--> statement-breakpoint
grant update (batches) on document_lines to keel_app;--> statement-breakpoint

-- The numbers belong to the item, so the whole organisation shares them, like the items do.
alter table batches enable row level security;--> statement-breakpoint
grant select, insert on batches to keel_app;--> statement-breakpoint
grant update (number, expires_on) on batches to keel_app;--> statement-breakpoint
create policy app_batches on batches to keel_app
  using (org_id = (select app_org_id()))
  with check (org_id = (select app_org_id()));--> statement-breakpoint

-- What is on the shelf of a branch is for those who see the branch.
alter table batch_stock enable row level security;--> statement-breakpoint
grant select, insert on batch_stock to keel_app;--> statement-breakpoint
grant update (quantity) on batch_stock to keel_app;--> statement-breakpoint
create policy app_batch_stock on batch_stock to keel_app
  using (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])))
  with check (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])));
