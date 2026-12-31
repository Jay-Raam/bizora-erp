ALTER TABLE "chat_profiles" ADD COLUMN "availability" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_profiles" ADD COLUMN "available_again" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chats" ADD COLUMN "source" uuid;--> statement-breakpoint
ALTER TABLE "chats" ADD COLUMN "synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chats" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "chats_source" ON "chats" USING btree ("org_id","kind","source");