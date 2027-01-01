CREATE TABLE "price_list_rates" (
	"org_id" uuid NOT NULL,
	"price_list_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"rate" bigint NOT NULL,
	CONSTRAINT "price_list_rates_price_list_id_item_id_pk" PRIMARY KEY("price_list_id","item_id"),
	CONSTRAINT "price_list_rates_rate" CHECK ("price_list_rates"."rate" >= 0)
);
--> statement-breakpoint
CREATE TABLE "price_lists" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"change" integer DEFAULT 0 NOT NULL,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_lists_org_id" UNIQUE("org_id","id"),
	CONSTRAINT "price_lists_change" CHECK ("price_lists"."change" between -10000 and 10000)
);
--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "price_list_id" uuid;--> statement-breakpoint
ALTER TABLE "price_list_rates" ADD CONSTRAINT "price_list_rates_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_list_rates" ADD CONSTRAINT "price_list_rates_org_id_price_list_id_price_lists_org_id_id_fk" FOREIGN KEY ("org_id","price_list_id") REFERENCES "public"."price_lists"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_list_rates" ADD CONSTRAINT "price_list_rates_org_id_item_id_items_org_id_id_fk" FOREIGN KEY ("org_id","item_id") REFERENCES "public"."items"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "price_lists_name" ON "price_lists" USING btree ("org_id",lower("name"));--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_org_id_price_list_id_price_lists_org_id_id_fk" FOREIGN KEY ("org_id","price_list_id") REFERENCES "public"."price_lists"("org_id","id") ON DELETE no action ON UPDATE no action;