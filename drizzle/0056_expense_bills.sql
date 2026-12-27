CREATE TABLE "expense_bills" (
	"org_id" uuid NOT NULL,
	"expense_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"bytes" integer NOT NULL,
	"sealed" "bytea" NOT NULL,
	"added_by" uuid NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expense_bills_org_id_expense_id_pk" PRIMARY KEY("org_id","expense_id")
);
--> statement-breakpoint
ALTER TABLE "expense_bills" ADD CONSTRAINT "expense_bills_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_bills" ADD CONSTRAINT "expense_bills_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_bills" ADD CONSTRAINT "expense_bills_org_id_expense_id_expenses_org_id_id_fk" FOREIGN KEY ("org_id","expense_id") REFERENCES "public"."expenses"("org_id","id") ON DELETE no action ON UPDATE no action;