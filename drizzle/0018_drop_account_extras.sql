ALTER TABLE "companies" DROP COLUMN "ho_location";--> statement-breakpoint
ALTER TABLE "companies" DROP COLUMN "ro_location";--> statement-breakpoint
ALTER TABLE "companies" DROP COLUMN "annual_turnover_cr";--> statement-breakpoint
UPDATE "companies" SET "city" = '', "state" = '', "remarks" = '' WHERE "kind" IN ('account', 'partner');
