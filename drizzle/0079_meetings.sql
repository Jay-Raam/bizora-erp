CREATE TABLE "chat_meetings" (
	"chat_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"minutes" integer NOT NULL,
	"is_open" boolean NOT NULL,
	"cancelled_at" timestamp with time zone,
	"reminded_at" timestamp with time zone,
	"woken_for" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "chat_meetings" ADD CONSTRAINT "chat_meetings_org_id_chat_id_chats_org_id_id_fk" FOREIGN KEY ("org_id","chat_id") REFERENCES "public"."chats"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_meetings_next" ON "chat_meetings" USING btree ("starts_at") WHERE "chat_meetings"."reminded_at" is null and "chat_meetings"."cancelled_at" is null;