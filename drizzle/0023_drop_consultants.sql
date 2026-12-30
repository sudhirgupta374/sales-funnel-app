DROP TABLE "project_consultants" CASCADE;--> statement-breakpoint
ALTER TABLE "companies" DROP COLUMN "role_ids";--> statement-breakpoint
DELETE FROM "master_items" WHERE "kind" = 'consultantRole';
