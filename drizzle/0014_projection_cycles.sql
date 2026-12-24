ALTER TABLE "projections" ADD COLUMN "cycle" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "projections" ADD COLUMN "source" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
UPDATE "projections" SET "cycle" = "month" WHERE "cycle" = '';
