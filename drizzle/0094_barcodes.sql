ALTER TABLE "items" ADD COLUMN "barcode" text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX "items_barcode" ON "items" USING btree ("org_id","barcode") WHERE "items"."barcode" <> '';--> statement-breakpoint
grant update (barcode) on items to keel_app;
