ALTER TABLE "activity" ADD COLUMN "is_note" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "location" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "city" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "state" text DEFAULT '' NOT NULL;--> statement-breakpoint
-- Existing activity: everything that isn't one of the app's automatic log lines was typed as a note.
UPDATE "activity" SET "is_note" = true WHERE NOT (
  "note" LIKE 'Project created%' OR "note" LIKE 'Opportunity “%' OR "note" LIKE 'Status changed%' OR "note" LIKE 'Reopened%'
  OR "note" LIKE 'Material value%' OR "note" LIKE 'Expected conversion moved%' OR "note" LIKE 'Owner changed%'
  OR "note" LIKE 'Added to the must-win%' OR "note" LIKE 'Removed from the must-win%' OR "note" LIKE 'Project cost changed%'
  OR "note" LIKE 'Project details updated%' OR "note" LIKE 'Won scope changed%' OR "note" LIKE 'Awarded %' OR "note" LIKE 'Balance of%'
  OR "note" LIKE 'Won details changed%' OR "note" LIKE 'Lost details changed%' OR "note" LIKE 'Dropped details changed%' OR "note" LIKE 'Open details changed%');
