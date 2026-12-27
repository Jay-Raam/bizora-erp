ALTER TABLE "branches" ADD COLUMN "hidden_menus" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "extra" "bytea";--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "employee_fields" jsonb DEFAULT '[]'::jsonb NOT NULL;