ALTER TABLE "master_items" ADD COLUMN "unit_id" integer;--> statement-breakpoint
ALTER TABLE "master_items" ADD CONSTRAINT "master_items_unit_id_master_items_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."master_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Existing application areas default to m².
UPDATE "master_items" SET "unit_id" = (SELECT "id" FROM "master_items" WHERE "kind" = 'unit' AND "name" = 'm²' LIMIT 1)
WHERE "kind" = 'applicationArea' AND "unit_id" IS NULL;
