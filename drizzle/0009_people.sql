CREATE TABLE "attendance_corrections" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"date" date NOT NULL,
	"came_at" timestamp with time zone,
	"left_at" timestamp with time zone,
	"reason" text NOT NULL,
	"status" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_corrections_order" CHECK ("attendance_corrections"."left_at" > "attendance_corrections"."came_at"),
	CONSTRAINT "attendance_corrections_both" CHECK (("attendance_corrections"."came_at" is null) = ("attendance_corrections"."left_at" is null))
);
--> statement-breakpoint
CREATE TABLE "attendance_days" (
	"org_id" uuid NOT NULL,
	"closing_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"date" date NOT NULL,
	"branch_id" uuid NOT NULL,
	"present" smallint NOT NULL,
	"paid_leave" smallint NOT NULL,
	"unpaid_leave" smallint NOT NULL,
	"holiday" smallint NOT NULL,
	"off" smallint NOT NULL,
	"absent" smallint NOT NULL,
	"came_at" timestamp with time zone,
	"left_at" timestamp with time zone,
	"worked_minutes" smallint NOT NULL,
	"late_minutes" smallint NOT NULL,
	"overtime_minutes" smallint NOT NULL,
	CONSTRAINT "attendance_days_closing_id_employee_id_date_pk" PRIMARY KEY("closing_id","employee_id","date"),
	CONSTRAINT "attendance_days_whole" CHECK ("attendance_days"."present" + "attendance_days"."paid_leave" + "attendance_days"."unpaid_leave" + "attendance_days"."holiday" + "attendance_days"."off" + "attendance_days"."absent" = 2)
);
--> statement-breakpoint
CREATE TABLE "attendance_months" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"month" text NOT NULL,
	"closed_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reopened_at" timestamp with time zone,
	CONSTRAINT "attendance_months_org_id" UNIQUE("org_id","id"),
	CONSTRAINT "attendance_months_month" CHECK ("attendance_months"."month" ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "departments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "departments_org_id" UNIQUE("org_id","id"),
	CONSTRAINT "departments_name" UNIQUE("org_id","name")
);
--> statement-breakpoint
CREATE TABLE "employee_postings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"branch_id" uuid NOT NULL,
	"department_id" uuid,
	"job_title" text NOT NULL,
	"manager_id" uuid,
	CONSTRAINT "employee_postings_day" UNIQUE("employee_id","starts_on")
);
--> statement-breakpoint
CREATE TABLE "employee_tasks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"done_at" timestamp with time zone,
	"done_by" uuid
);
--> statement-breakpoint
CREATE TABLE "employees" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"user_id" uuid,
	"phone" text DEFAULT '' NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"birth_date" date,
	"emergency_name" text DEFAULT '' NOT NULL,
	"emergency_phone" text DEFAULT '' NOT NULL,
	"joined_on" date NOT NULL,
	"probation_until" date,
	"confirmed_on" date,
	"resigned_on" date,
	"last_day" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employees_org_id" UNIQUE("org_id","id"),
	CONSTRAINT "employees_code" UNIQUE("org_id","code"),
	CONSTRAINT "employees_user" UNIQUE("org_id","user_id"),
	CONSTRAINT "employees_email_lowercase" CHECK ("employees"."email" = lower("employees"."email")),
	CONSTRAINT "employees_days" CHECK ("employees"."last_day" >= "employees"."joined_on")
);
--> statement-breakpoint
CREATE TABLE "holidays" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"branch_id" uuid,
	"date" date NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "holidays_once" UNIQUE NULLS NOT DISTINCT("org_id","date","branch_id")
);
--> statement-breakpoint
CREATE TABLE "leave_days" (
	"org_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"date" date NOT NULL,
	"half" smallint NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "leave_days_request_id_date_half_pk" PRIMARY KEY("request_id","date","half"),
	CONSTRAINT "leave_days_half" CHECK ("leave_days"."half" in (1, 2))
);
--> statement-breakpoint
CREATE TABLE "leave_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"leave_type_id" uuid NOT NULL,
	"year" smallint NOT NULL,
	"kind" text NOT NULL,
	"half_days" smallint NOT NULL,
	"period" text,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leave_entries_once" UNIQUE("employee_id","leave_type_id","period")
);
--> statement-breakpoint
CREATE TABLE "leave_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"leave_type_id" uuid NOT NULL,
	"from_day" date NOT NULL,
	"to_day" date NOT NULL,
	"half_days" smallint NOT NULL,
	"reason" text NOT NULL,
	"status" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leave_requests_org_id" UNIQUE("org_id","id")
);
--> statement-breakpoint
CREATE TABLE "leave_types" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"paid" boolean NOT NULL,
	"per_year" smallint NOT NULL,
	"given" text NOT NULL,
	"carry_max" smallint NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "leave_types_org_id" UNIQUE("org_id","id"),
	CONSTRAINT "leave_types_name" UNIQUE("org_id","name")
);
--> statement-breakpoint
CREATE TABLE "punches" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"source" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "punches_once" UNIQUE("employee_id","at")
);
--> statement-breakpoint
CREATE TABLE "shift_assignments" (
	"org_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"shift_id" uuid NOT NULL,
	CONSTRAINT "shift_assignments_employee_id_starts_on_pk" PRIMARY KEY("employee_id","starts_on")
);
--> statement-breakpoint
CREATE TABLE "shifts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"starts_at" smallint NOT NULL,
	"ends_at" smallint NOT NULL,
	"break_minutes" smallint NOT NULL,
	"grace_minutes" smallint NOT NULL,
	"full_day_minutes" smallint NOT NULL,
	"half_day_minutes" smallint NOT NULL,
	"off_days" jsonb NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "shifts_org_id" UNIQUE("org_id","id"),
	CONSTRAINT "shifts_name" UNIQUE("org_id","name")
);
--> statement-breakpoint
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_org_id_employee_id_employees_org_id_id_fk" FOREIGN KEY ("org_id","employee_id") REFERENCES "public"."employees"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_org_id_closing_id_attendance_months_org_id_id_fk" FOREIGN KEY ("org_id","closing_id") REFERENCES "public"."attendance_months"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_org_id_employee_id_employees_org_id_id_fk" FOREIGN KEY ("org_id","employee_id") REFERENCES "public"."employees"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_org_id_branch_id_branches_org_id_id_fk" FOREIGN KEY ("org_id","branch_id") REFERENCES "public"."branches"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_months" ADD CONSTRAINT "attendance_months_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_months" ADD CONSTRAINT "attendance_months_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "departments" ADD CONSTRAINT "departments_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_postings" ADD CONSTRAINT "employee_postings_org_id_employee_id_employees_org_id_id_fk" FOREIGN KEY ("org_id","employee_id") REFERENCES "public"."employees"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_postings" ADD CONSTRAINT "employee_postings_org_id_branch_id_branches_org_id_id_fk" FOREIGN KEY ("org_id","branch_id") REFERENCES "public"."branches"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_postings" ADD CONSTRAINT "employee_postings_org_id_department_id_departments_org_id_id_fk" FOREIGN KEY ("org_id","department_id") REFERENCES "public"."departments"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_postings" ADD CONSTRAINT "employee_postings_org_id_manager_id_employees_org_id_id_fk" FOREIGN KEY ("org_id","manager_id") REFERENCES "public"."employees"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_tasks" ADD CONSTRAINT "employee_tasks_done_by_users_id_fk" FOREIGN KEY ("done_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_tasks" ADD CONSTRAINT "employee_tasks_org_id_employee_id_employees_org_id_id_fk" FOREIGN KEY ("org_id","employee_id") REFERENCES "public"."employees"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_org_id_branch_id_branches_org_id_id_fk" FOREIGN KEY ("org_id","branch_id") REFERENCES "public"."branches"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_org_id_branch_id_branches_org_id_id_fk" FOREIGN KEY ("org_id","branch_id") REFERENCES "public"."branches"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_days" ADD CONSTRAINT "leave_days_org_id_request_id_leave_requests_org_id_id_fk" FOREIGN KEY ("org_id","request_id") REFERENCES "public"."leave_requests"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_days" ADD CONSTRAINT "leave_days_org_id_employee_id_employees_org_id_id_fk" FOREIGN KEY ("org_id","employee_id") REFERENCES "public"."employees"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_entries" ADD CONSTRAINT "leave_entries_org_id_employee_id_employees_org_id_id_fk" FOREIGN KEY ("org_id","employee_id") REFERENCES "public"."employees"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_entries" ADD CONSTRAINT "leave_entries_org_id_leave_type_id_leave_types_org_id_id_fk" FOREIGN KEY ("org_id","leave_type_id") REFERENCES "public"."leave_types"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_org_id_employee_id_employees_org_id_id_fk" FOREIGN KEY ("org_id","employee_id") REFERENCES "public"."employees"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_org_id_leave_type_id_leave_types_org_id_id_fk" FOREIGN KEY ("org_id","leave_type_id") REFERENCES "public"."leave_types"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "punches" ADD CONSTRAINT "punches_org_id_employee_id_employees_org_id_id_fk" FOREIGN KEY ("org_id","employee_id") REFERENCES "public"."employees"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_assignments" ADD CONSTRAINT "shift_assignments_org_id_employee_id_employees_org_id_id_fk" FOREIGN KEY ("org_id","employee_id") REFERENCES "public"."employees"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_assignments" ADD CONSTRAINT "shift_assignments_org_id_shift_id_shifts_org_id_id_fk" FOREIGN KEY ("org_id","shift_id") REFERENCES "public"."shifts"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attendance_corrections_day" ON "attendance_corrections" USING btree ("employee_id","date");--> statement-breakpoint
CREATE INDEX "attendance_days_employee" ON "attendance_days" USING btree ("employee_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_months_once" ON "attendance_months" USING btree ("org_id","month") WHERE "attendance_months"."reopened_at" is null;--> statement-breakpoint
CREATE INDEX "employee_postings_manager" ON "employee_postings" USING btree ("org_id","manager_id");--> statement-breakpoint
CREATE INDEX "employee_tasks_employee" ON "employee_tasks" USING btree ("employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "employees_email" ON "employees" USING btree ("org_id","email") WHERE "employees"."email" <> '';--> statement-breakpoint
CREATE INDEX "employees_name" ON "employees" USING btree ("org_id","name","id");--> statement-breakpoint
CREATE UNIQUE INDEX "leave_days_once" ON "leave_days" USING btree ("employee_id","date","half") WHERE "leave_days"."active";--> statement-breakpoint
CREATE INDEX "leave_entries_balance" ON "leave_entries" USING btree ("employee_id","year","leave_type_id");--> statement-breakpoint
CREATE INDEX "leave_requests_list" ON "leave_requests" USING btree ("org_id","from_day","id");--> statement-breakpoint
CREATE INDEX "leave_requests_employee" ON "leave_requests" USING btree ("employee_id","from_day");--> statement-breakpoint
CREATE UNIQUE INDEX "shifts_one_default" ON "shifts" USING btree ("org_id") WHERE "shifts"."is_default";