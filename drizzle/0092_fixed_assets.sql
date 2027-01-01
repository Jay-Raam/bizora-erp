CREATE TABLE "asset_run_lines" (
	"org_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	CONSTRAINT "asset_run_lines_run_id_asset_id_pk" PRIMARY KEY("run_id","asset_id"),
	CONSTRAINT "asset_run_lines_amount" CHECK ("asset_run_lines"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "asset_runs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"through" date NOT NULL,
	"leaving" boolean NOT NULL,
	"amount" bigint NOT NULL,
	"entry_id" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_runs_org_id" UNIQUE("org_id","id"),
	CONSTRAINT "asset_runs_amount" CHECK ("asset_runs"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "assets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"name" text NOT NULL,
	"number" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"used_from" date NOT NULL,
	"cost" bigint NOT NULL,
	"residual" bigint DEFAULT 0 NOT NULL,
	"method" text NOT NULL,
	"life_months" integer,
	"rate" integer,
	"opening" bigint DEFAULT 0 NOT NULL,
	"opening_on" date,
	"gone_on" date,
	"gone_how" text,
	"gone_price" bigint,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assets_org_id" UNIQUE("org_id","id"),
	CONSTRAINT "assets_figures" CHECK ("assets"."cost" > 0 and "assets"."residual" >= 0 and "assets"."opening" >= 0
        and "assets"."residual" + "assets"."opening" <= "assets"."cost"),
	CONSTRAINT "assets_method" CHECK (("assets"."method" = 'straight' and "assets"."life_months" > 0)
        or ("assets"."method" = 'reducing' and "assets"."rate" between 1 and 10000))
);
--> statement-breakpoint
ALTER TABLE "asset_run_lines" ADD CONSTRAINT "asset_run_lines_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_run_lines" ADD CONSTRAINT "asset_run_lines_org_id_run_id_asset_runs_org_id_id_fk" FOREIGN KEY ("org_id","run_id") REFERENCES "public"."asset_runs"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_run_lines" ADD CONSTRAINT "asset_run_lines_org_id_asset_id_assets_org_id_id_fk" FOREIGN KEY ("org_id","asset_id") REFERENCES "public"."assets"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_runs" ADD CONSTRAINT "asset_runs_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_runs" ADD CONSTRAINT "asset_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_runs" ADD CONSTRAINT "asset_runs_org_id_branch_id_branches_org_id_id_fk" FOREIGN KEY ("org_id","branch_id") REFERENCES "public"."branches"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_runs" ADD CONSTRAINT "asset_runs_org_id_entry_id_journal_entries_org_id_id_fk" FOREIGN KEY ("org_id","entry_id") REFERENCES "public"."journal_entries"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_org_id_branch_id_branches_org_id_id_fk" FOREIGN KEY ("org_id","branch_id") REFERENCES "public"."branches"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_org_id_account_id_accounts_org_id_id_fk" FOREIGN KEY ("org_id","account_id") REFERENCES "public"."accounts"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "asset_run_lines_asset" ON "asset_run_lines" USING btree ("asset_id");--> statement-breakpoint
CREATE INDEX "asset_runs_through" ON "asset_runs" USING btree ("org_id","through");--> statement-breakpoint
CREATE INDEX "assets_name" ON "assets" USING btree ("org_id","name","id");--> statement-breakpoint
CREATE INDEX "assets_branch" ON "assets" USING btree ("org_id","branch_id");