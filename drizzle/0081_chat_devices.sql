CREATE TABLE "chat_device_keys" (
	"org_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"keys_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"sealed" text NOT NULL,
	CONSTRAINT "chat_device_keys_device_id_keys_id_pk" PRIMARY KEY("device_id","keys_id"),
	CONSTRAINT "chat_device_keys_sealed" CHECK ("chat_device_keys"."sealed" ~ '^[A-Za-z0-9+/]+={0,2}$' and length("chat_device_keys"."sealed") >= 100)
);
--> statement-breakpoint
CREATE TABLE "chat_devices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"exchange_key" text NOT NULL,
	"name" text NOT NULL,
	"is_pin" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "chat_devices_whose" UNIQUE("org_id","user_id","id"),
	CONSTRAINT "chat_devices_key" CHECK (length("chat_devices"."exchange_key") = 88)
);
--> statement-breakpoint
CREATE TABLE "chat_pins" (
	"device_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"salt" text NOT NULL,
	"proof_hash" "bytea" NOT NULL,
	"sealed" "bytea" NOT NULL,
	"locks_all" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chat_admin_keys" ALTER COLUMN "salt" SET DEFAULT '';--> statement-breakpoint
ALTER TABLE "chat_admin_keys" ADD COLUMN "owner_keys_id" uuid;--> statement-breakpoint
ALTER TABLE "chat_members" ADD COLUMN "locked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_person_keys" ADD CONSTRAINT "chat_person_keys_whose" UNIQUE("org_id","user_id","id");--> statement-breakpoint
ALTER TABLE "chat_device_keys" ADD CONSTRAINT "chat_device_keys_org_id_user_id_keys_id_chat_person_keys_org_id_user_id_id_fk" FOREIGN KEY ("org_id","user_id","keys_id") REFERENCES "public"."chat_person_keys"("org_id","user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_device_keys" ADD CONSTRAINT "chat_device_keys_org_id_user_id_device_id_chat_devices_org_id_user_id_id_fk" FOREIGN KEY ("org_id","user_id","device_id") REFERENCES "public"."chat_devices"("org_id","user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_devices" ADD CONSTRAINT "chat_devices_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_devices" ADD CONSTRAINT "chat_devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_pins" ADD CONSTRAINT "chat_pins_org_id_user_id_device_id_chat_devices_org_id_user_id_id_fk" FOREIGN KEY ("org_id","user_id","device_id") REFERENCES "public"."chat_devices"("org_id","user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_devices_one_pin" ON "chat_devices" USING btree ("org_id","user_id") WHERE "chat_devices"."is_pin" and "chat_devices"."removed_at" is null;--> statement-breakpoint
ALTER TABLE "chat_admin_keys" ADD CONSTRAINT "chat_admin_keys_owner_keys_id_chat_person_keys_id_fk" FOREIGN KEY ("owner_keys_id") REFERENCES "public"."chat_person_keys"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_key_copies" ADD CONSTRAINT "chat_key_copies_sealed" CHECK ("chat_key_copies"."sealed" ~ '^[A-Za-z0-9+/]+={0,2}$' and length("chat_key_copies"."sealed") >= 100);--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_sealed" CHECK ("chat_messages"."sealed" ~ '^[A-Za-z0-9+/]+={0,2}$' and length("chat_messages"."sealed") >= 100);--> statement-breakpoint
ALTER TABLE "chat_reactions" ADD CONSTRAINT "chat_reactions_sealed" CHECK ("chat_reactions"."sealed" ~ '^[A-Za-z0-9+/]+={0,2}$' and length("chat_reactions"."sealed") >= 100);