ALTER TABLE "roles" ADD COLUMN "start_page" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "roles" ADD COLUMN "closed_at" timestamp with time zone;