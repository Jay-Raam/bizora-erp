CREATE TABLE "gst_quarterly" (
	"org_id" uuid NOT NULL,
	"gstin" text NOT NULL,
	CONSTRAINT "gst_quarterly_org_id_gstin_pk" PRIMARY KEY("org_id","gstin")
);
--> statement-breakpoint
ALTER TABLE "gst_quarterly" ADD CONSTRAINT "gst_quarterly_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE no action ON UPDATE no action;