ALTER TABLE "branches" ADD COLUMN "invoice_prefix" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "po_prefix" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "bill_prefix" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "employee_fields_chosen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "stage" text DEFAULT 'done' NOT NULL;--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "setup_locked_at" timestamp with time zone;