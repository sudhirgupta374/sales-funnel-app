ALTER TABLE "opportunities" ADD COLUMN "status_changed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "dropped" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "dropped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "drop_reason" text DEFAULT '' NOT NULL;--> statement-breakpoint
-- An opportunity whose status has ever changed (or is no longer an open status, or isn't the starting status) can't be deleted.
UPDATE "opportunities" o SET "status_changed" = true
WHERE o."sales_status_id" NOT IN (SELECT "id" FROM "master_items" WHERE "kind" = 'salesStatus' AND "tag" = 'open' AND "locked")
   OR EXISTS (SELECT 1 FROM "activity" a WHERE a."opportunity_id" = o."id" AND (a."note" LIKE 'Status changed%' OR a."note" LIKE 'Reopened%'));
