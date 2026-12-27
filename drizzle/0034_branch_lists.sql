ALTER TABLE "items" DROP CONSTRAINT "items_org_code";--> statement-breakpoint
DROP INDEX "contacts_gstin";--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "branch_ids" uuid[];--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "branch_ids" uuid[];--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "branch_ids" uuid[];--> statement-breakpoint
CREATE INDEX "items_org_code" ON "items" USING btree ("org_id","code");--> statement-breakpoint
CREATE INDEX "contacts_gstin" ON "contacts" USING btree ("org_id","gstin") WHERE "contacts"."gstin" is not null;