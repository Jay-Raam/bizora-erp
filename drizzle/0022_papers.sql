CREATE TABLE "document_settings" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"paper" jsonb NOT NULL,
	"payment" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organisation_images" (
	"org_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"version" uuid DEFAULT uuidv7() NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"sealed" "bytea" NOT NULL,
	CONSTRAINT "organisation_images_org_id_kind_pk" PRIMARY KEY("org_id","kind")
);
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "terms" text;--> statement-breakpoint
ALTER TABLE "document_settings" ADD CONSTRAINT "document_settings_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisation_images" ADD CONSTRAINT "organisation_images_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;