ALTER TABLE "journal_entries" DROP CONSTRAINT "journal_entries_source_once";--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "revised_in" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "pending_change" jsonb;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD COLUMN "revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_source_once" UNIQUE("org_id","source_type","source_id","revision");