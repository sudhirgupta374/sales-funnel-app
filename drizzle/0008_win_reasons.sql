ALTER TABLE "opportunities" ADD COLUMN "win_reason_id" integer;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_win_reason_id_master_items_id_fk" FOREIGN KEY ("win_reason_id") REFERENCES "public"."master_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- The "Lost reasons" master becomes "Win / loss reasons": existing reasons apply to both, "Partial award" only to losses.
UPDATE "master_items" SET "tag" = CASE WHEN lower("name") = 'partial award' THEN 'loss' ELSE 'both' END
WHERE "kind" = 'lostReason' AND "tag" = '';
