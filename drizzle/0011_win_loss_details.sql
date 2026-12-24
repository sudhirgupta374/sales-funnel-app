ALTER TABLE "opportunities" ADD COLUMN "reason2_id" integer;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "reason3_id" integer;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "our_position" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "against_competitor_id" integer;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "against_unknown" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "competitor_position" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "quotation_value_l" double precision;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_reason2_id_master_items_id_fk" FOREIGN KEY ("reason2_id") REFERENCES "public"."master_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_reason3_id_master_items_id_fk" FOREIGN KEY ("reason3_id") REFERENCES "public"."master_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_against_competitor_id_master_items_id_fk" FOREIGN KEY ("against_competitor_id") REFERENCES "public"."master_items"("id") ON DELETE no action ON UPDATE no action;