CREATE TABLE "pay_components" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"is_wage" boolean NOT NULL,
	"position" smallint NOT NULL,
	"closed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "pay_extras" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"month" text NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"amount" bigint NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "pay_extras_amount" CHECK ("pay_extras"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "pay_profiles" (
	"employee_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"pan" "bytea",
	"pan_end" text DEFAULT '' NOT NULL,
	"account_number" "bytea",
	"account_end" text DEFAULT '' NOT NULL,
	"ifsc" text DEFAULT '' NOT NULL,
	"uan" text DEFAULT '' NOT NULL,
	"esi_number" text DEFAULT '' NOT NULL,
	"pf" boolean DEFAULT true NOT NULL,
	"pf_on_all" boolean DEFAULT false NOT NULL,
	"pension" boolean DEFAULT true NOT NULL,
	"esi" boolean DEFAULT true NOT NULL,
	"professional_tax" boolean DEFAULT true NOT NULL,
	"disabled" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pay_rules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"place" text DEFAULT '' NOT NULL,
	"starts_on" date NOT NULL,
	"values" jsonb NOT NULL,
	CONSTRAINT "pay_rules_once" UNIQUE("org_id","kind","place","starts_on"),
	CONSTRAINT "pay_rules_place" CHECK (("pay_rules"."kind" = 'pt') = ("pay_rules"."place" <> ''))
);
--> statement-breakpoint
CREATE TABLE "pay_runs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"month" text NOT NULL,
	"status" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"rules" jsonb NOT NULL,
	"left_out" jsonb NOT NULL,
	"people" integer NOT NULL,
	"gross" bigint NOT NULL,
	"net" bigint NOT NULL,
	"cost" bigint NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"entry_id" uuid,
	CONSTRAINT "pay_runs_org_id" UNIQUE("org_id","id")
);
--> statement-breakpoint
CREATE TABLE "pay_settings" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"pf_on" boolean NOT NULL,
	"pf_code" text NOT NULL,
	"esi_on" boolean NOT NULL,
	"esi_code" text NOT NULL,
	"tax_on" boolean NOT NULL,
	"tan" text NOT NULL,
	"overtime_percent" smallint NOT NULL,
	"tax_places" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payslips" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"month" text NOT NULL,
	"branch_id" uuid NOT NULL,
	"department" text,
	"name" text NOT NULL,
	"code" text NOT NULL,
	"job_title" text NOT NULL,
	"employed_halves" smallint NOT NULL,
	"unpaid_halves" smallint NOT NULL,
	"lines" jsonb NOT NULL,
	"shares" jsonb NOT NULL,
	"warnings" jsonb NOT NULL,
	"gross" bigint NOT NULL,
	"wages" bigint NOT NULL,
	"taxable" bigint NOT NULL,
	"pf_wages" bigint NOT NULL,
	"pension_wages" bigint NOT NULL,
	"pf_employee" bigint NOT NULL,
	"pf_employer" bigint NOT NULL,
	"pension" bigint NOT NULL,
	"insurance" bigint NOT NULL,
	"pf_admin" bigint NOT NULL,
	"esi_wages" bigint NOT NULL,
	"esi_employee" bigint NOT NULL,
	"esi_employer" bigint NOT NULL,
	"professional_tax" bigint NOT NULL,
	"income_tax" bigint NOT NULL,
	"loans" bigint NOT NULL,
	"other_deductions" bigint NOT NULL,
	"net" bigint NOT NULL,
	"cost" bigint NOT NULL,
	"finished" boolean DEFAULT false NOT NULL,
	"payment_id" uuid,
	CONSTRAINT "payslips_once" UNIQUE("run_id","employee_id"),
	CONSTRAINT "payslips_net" CHECK ("payslips"."net" = "payslips"."gross" - "payslips"."pf_employee" - "payslips"."esi_employee"
        - "payslips"."professional_tax" - "payslips"."income_tax" - "payslips"."loans" - "payslips"."other_deductions"),
	CONSTRAINT "payslips_cost" CHECK ("payslips"."cost" = "payslips"."gross" - "payslips"."other_deductions" + "payslips"."pf_employer"
        + "payslips"."pension" + "payslips"."insurance" + "payslips"."pf_admin" + "payslips"."esi_employer")
);
--> statement-breakpoint
CREATE TABLE "salaries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"lines" jsonb NOT NULL,
	"total" bigint NOT NULL,
	"reason" text NOT NULL,
	"status" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "salaries_total" CHECK ("salaries"."total" > 0)
);
--> statement-breakpoint
CREATE TABLE "salary_payments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"date" date NOT NULL,
	"account_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"people" integer NOT NULL,
	"entry_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "salary_payments_org_id" UNIQUE("org_id","id")
);
--> statement-breakpoint
CREATE TABLE "staff_loans" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"given_on" date NOT NULL,
	"amount" bigint NOT NULL,
	"monthly" bigint NOT NULL,
	"paid_back" bigint DEFAULT 0 NOT NULL,
	"note" text NOT NULL,
	"entry_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_loans_amounts" CHECK ("staff_loans"."amount" > 0 and "staff_loans"."monthly" > 0),
	CONSTRAINT "staff_loans_paid_back" CHECK ("staff_loans"."paid_back" >= 0 and "staff_loans"."paid_back" <= "staff_loans"."amount")
);
--> statement-breakpoint
CREATE TABLE "tax_declarations" (
	"org_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"year" text NOT NULL,
	"regime" text NOT NULL,
	"deductions" bigint NOT NULL,
	"earlier_income" bigint NOT NULL,
	"earlier_tax" bigint NOT NULL,
	CONSTRAINT "tax_declarations_employee_id_year_pk" PRIMARY KEY("employee_id","year"),
	CONSTRAINT "tax_declarations_amounts" CHECK ("tax_declarations"."deductions" >= 0 and "tax_declarations"."earlier_income" >= 0 and "tax_declarations"."earlier_tax" >= 0)
);
--> statement-breakpoint
ALTER TABLE "pay_components" ADD CONSTRAINT "pay_components_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_extras" ADD CONSTRAINT "pay_extras_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_extras" ADD CONSTRAINT "pay_extras_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_extras" ADD CONSTRAINT "pay_extras_org_id_employee_id_employees_org_id_id_fk" FOREIGN KEY ("org_id","employee_id") REFERENCES "public"."employees"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_profiles" ADD CONSTRAINT "pay_profiles_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_profiles" ADD CONSTRAINT "pay_profiles_org_id_employee_id_employees_org_id_id_fk" FOREIGN KEY ("org_id","employee_id") REFERENCES "public"."employees"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_rules" ADD CONSTRAINT "pay_rules_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_runs" ADD CONSTRAINT "pay_runs_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_runs" ADD CONSTRAINT "pay_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_runs" ADD CONSTRAINT "pay_runs_entry_id_journal_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_settings" ADD CONSTRAINT "pay_settings_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_org_id_employee_id_employees_org_id_id_fk" FOREIGN KEY ("org_id","employee_id") REFERENCES "public"."employees"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_org_id_run_id_pay_runs_org_id_id_fk" FOREIGN KEY ("org_id","run_id") REFERENCES "public"."pay_runs"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_org_id_branch_id_branches_org_id_id_fk" FOREIGN KEY ("org_id","branch_id") REFERENCES "public"."branches"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_org_id_payment_id_salary_payments_org_id_id_fk" FOREIGN KEY ("org_id","payment_id") REFERENCES "public"."salary_payments"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salaries" ADD CONSTRAINT "salaries_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salaries" ADD CONSTRAINT "salaries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salaries" ADD CONSTRAINT "salaries_org_id_employee_id_employees_org_id_id_fk" FOREIGN KEY ("org_id","employee_id") REFERENCES "public"."employees"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_payments" ADD CONSTRAINT "salary_payments_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_payments" ADD CONSTRAINT "salary_payments_entry_id_journal_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_payments" ADD CONSTRAINT "salary_payments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_payments" ADD CONSTRAINT "salary_payments_org_id_run_id_pay_runs_org_id_id_fk" FOREIGN KEY ("org_id","run_id") REFERENCES "public"."pay_runs"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_payments" ADD CONSTRAINT "salary_payments_org_id_account_id_accounts_org_id_id_fk" FOREIGN KEY ("org_id","account_id") REFERENCES "public"."accounts"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_loans" ADD CONSTRAINT "staff_loans_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_loans" ADD CONSTRAINT "staff_loans_entry_id_journal_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_loans" ADD CONSTRAINT "staff_loans_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_loans" ADD CONSTRAINT "staff_loans_org_id_employee_id_employees_org_id_id_fk" FOREIGN KEY ("org_id","employee_id") REFERENCES "public"."employees"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_declarations" ADD CONSTRAINT "tax_declarations_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_declarations" ADD CONSTRAINT "tax_declarations_org_id_employee_id_employees_org_id_id_fk" FOREIGN KEY ("org_id","employee_id") REFERENCES "public"."employees"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pay_components_name" ON "pay_components" USING btree ("org_id",lower("name")) WHERE "pay_components"."closed_at" is null;--> statement-breakpoint
CREATE INDEX "pay_extras_month" ON "pay_extras" USING btree ("org_id","month");--> statement-breakpoint
CREATE UNIQUE INDEX "pay_runs_month" ON "pay_runs" USING btree ("org_id","month") WHERE "pay_runs"."status" <> 'discarded';--> statement-breakpoint
CREATE INDEX "payslips_employee" ON "payslips" USING btree ("employee_id","month");--> statement-breakpoint
CREATE INDEX "payslips_month" ON "payslips" USING btree ("org_id","month");--> statement-breakpoint
CREATE UNIQUE INDEX "salaries_day" ON "salaries" USING btree ("employee_id","starts_on") WHERE "salaries"."status" <> 'stopped';--> statement-breakpoint
CREATE INDEX "staff_loans_employee" ON "staff_loans" USING btree ("employee_id");