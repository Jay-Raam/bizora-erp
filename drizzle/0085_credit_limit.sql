ALTER TABLE "contacts" ADD COLUMN "credit_limit" bigint;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_credit_limit" CHECK ("contacts"."credit_limit" >= 0);