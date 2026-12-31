CREATE TABLE "chat_admin_keys" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"exchange_key" text NOT NULL,
	"salt" text NOT NULL,
	"backup" text NOT NULL,
	"made_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"replaced_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "chat_backups" (
	"keys_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"salt" text NOT NULL,
	"proof_hash" "bytea" NOT NULL,
	"sealed" "bytea" NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_key_copies" (
	"org_id" uuid NOT NULL,
	"chat_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"keys_id" uuid NOT NULL,
	"sealed" text NOT NULL,
	CONSTRAINT "chat_key_copies_chat_id_version_keys_id_pk" PRIMARY KEY("chat_id","version","keys_id")
);
--> statement-breakpoint
CREATE TABLE "chat_keys" (
	"org_id" uuid NOT NULL,
	"chat_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"made_by" uuid NOT NULL,
	"admin_key_id" uuid NOT NULL,
	"admin_sealed" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_keys_chat_id_version_pk" PRIMARY KEY("chat_id","version")
);
--> statement-breakpoint
CREATE TABLE "chat_members" (
	"org_id" uuid NOT NULL,
	"chat_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered_to" uuid,
	"read_to" uuid,
	CONSTRAINT "chat_members_chat_id_user_id_pk" PRIMARY KEY("chat_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"chat_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"sender_id" uuid NOT NULL,
	"sender_keys_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"sealed" text,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "chat_messages_once" UNIQUE("chat_id","client_id")
);
--> statement-breakpoint
CREATE TABLE "chat_openings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"chat_id" uuid NOT NULL,
	"opened_by" uuid NOT NULL,
	"reason" text NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_person_keys" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"exchange_key" text NOT NULL,
	"signing_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"replaced_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "chat_seen" (
	"org_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_seen_org_id_user_id_pk" PRIMARY KEY("org_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "chats" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"pair" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_message_id" uuid,
	CONSTRAINT "chats_org_id" UNIQUE("org_id","id"),
	CONSTRAINT "chats_direct_has_pair" CHECK (("chats"."kind" = 'direct') = ("chats"."pair" is not null))
);
--> statement-breakpoint
ALTER TABLE "chat_admin_keys" ADD CONSTRAINT "chat_admin_keys_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_admin_keys" ADD CONSTRAINT "chat_admin_keys_made_by_users_id_fk" FOREIGN KEY ("made_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_backups" ADD CONSTRAINT "chat_backups_keys_id_chat_person_keys_id_fk" FOREIGN KEY ("keys_id") REFERENCES "public"."chat_person_keys"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_key_copies" ADD CONSTRAINT "chat_key_copies_keys_id_chat_person_keys_id_fk" FOREIGN KEY ("keys_id") REFERENCES "public"."chat_person_keys"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_key_copies" ADD CONSTRAINT "chat_key_copies_chat_id_version_chat_keys_chat_id_version_fk" FOREIGN KEY ("chat_id","version") REFERENCES "public"."chat_keys"("chat_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_keys" ADD CONSTRAINT "chat_keys_made_by_chat_person_keys_id_fk" FOREIGN KEY ("made_by") REFERENCES "public"."chat_person_keys"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_keys" ADD CONSTRAINT "chat_keys_admin_key_id_chat_admin_keys_id_fk" FOREIGN KEY ("admin_key_id") REFERENCES "public"."chat_admin_keys"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_keys" ADD CONSTRAINT "chat_keys_org_id_chat_id_chats_org_id_id_fk" FOREIGN KEY ("org_id","chat_id") REFERENCES "public"."chats"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_members" ADD CONSTRAINT "chat_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_members" ADD CONSTRAINT "chat_members_org_id_chat_id_chats_org_id_id_fk" FOREIGN KEY ("org_id","chat_id") REFERENCES "public"."chats"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_sender_id_users_id_fk" FOREIGN KEY ("sender_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_sender_keys_id_chat_person_keys_id_fk" FOREIGN KEY ("sender_keys_id") REFERENCES "public"."chat_person_keys"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_org_id_chat_id_chats_org_id_id_fk" FOREIGN KEY ("org_id","chat_id") REFERENCES "public"."chats"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_chat_id_version_chat_keys_chat_id_version_fk" FOREIGN KEY ("chat_id","version") REFERENCES "public"."chat_keys"("chat_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_openings" ADD CONSTRAINT "chat_openings_opened_by_users_id_fk" FOREIGN KEY ("opened_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_openings" ADD CONSTRAINT "chat_openings_org_id_chat_id_chats_org_id_id_fk" FOREIGN KEY ("org_id","chat_id") REFERENCES "public"."chats"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_person_keys" ADD CONSTRAINT "chat_person_keys_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_person_keys" ADD CONSTRAINT "chat_person_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_seen" ADD CONSTRAINT "chat_seen_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_admin_keys_one_now" ON "chat_admin_keys" USING btree ("org_id") WHERE "chat_admin_keys"."replaced_at" is null;--> statement-breakpoint
CREATE INDEX "chat_members_user" ON "chat_members" USING btree ("org_id","user_id");--> statement-breakpoint
CREATE INDEX "chat_messages_chat" ON "chat_messages" USING btree ("chat_id","id");--> statement-breakpoint
CREATE INDEX "chat_openings_person" ON "chat_openings" USING btree ("opened_by","chat_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_person_keys_one_now" ON "chat_person_keys" USING btree ("org_id","user_id") WHERE "chat_person_keys"."replaced_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "chats_pair" ON "chats" USING btree ("org_id","pair");