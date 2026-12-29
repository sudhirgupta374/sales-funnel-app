ALTER TABLE "companies" ADD COLUMN "payment_term_id" integer;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "no_competitor" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_payment_term_id_master_items_id_fk" FOREIGN KEY ("payment_term_id") REFERENCES "public"."master_items"("id") ON DELETE no action ON UPDATE no action;