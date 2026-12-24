ALTER TABLE "opportunities" ADD COLUMN "won_value_l" double precision;--> statement-breakpoint
-- Opportunities already won: their current value becomes the value at award.
UPDATE "opportunities" o SET "won_value_l" = COALESCE((
  SELECT SUM(a."qty" * l."consumption" * l."rate") / 100000 FROM "application_areas" a JOIN "product_lines" l ON l."application_area_id" = a."id"
  WHERE a."opportunity_id" = o."id"), 0)
WHERE o."sales_status_id" IN (SELECT "id" FROM "master_items" WHERE "kind" = 'salesStatus' AND "tag" = 'won') AND o."won_value_l" IS NULL;
