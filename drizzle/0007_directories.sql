CREATE TABLE "project_consultants" (
	"project_id" integer NOT NULL,
	"role_id" integer NOT NULL,
	"company_id" integer NOT NULL,
	CONSTRAINT "project_consultants_project_id_role_id_pk" PRIMARY KEY("project_id","role_id")
);
--> statement-breakpoint
ALTER TABLE "projects" DROP CONSTRAINT "projects_consultant_id_companies_id_fk";
--> statement-breakpoint
ALTER TABLE "projects" DROP CONSTRAINT "projects_pmc_id_companies_id_fk";
--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "is_applicator" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "is_distributor" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "role_ids" integer[] DEFAULT '{}'::integer[] NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "approved" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "created_by" integer;--> statement-breakpoint
ALTER TABLE "project_consultants" ADD CONSTRAINT "project_consultants_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_consultants" ADD CONSTRAINT "project_consultants_role_id_master_items_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."master_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_consultants" ADD CONSTRAINT "project_consultants_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Consultant roles (an admin master)
INSERT INTO "master_items" ("kind", "name", "sort_order")
SELECT 'consultantRole', v.name, v.ord FROM (VALUES ('Architect', 1), ('Project management consultant', 2), ('Cost consultant', 3), ('Structural consultant', 4)) AS v(name, ord)
WHERE NOT EXISTS (SELECT 1 FROM "master_items" WHERE "kind" = 'consultantRole');--> statement-breakpoint
-- EPC / civil contractors become accounts of type EPC
UPDATE "companies" SET "kind" = 'account', "account_type" = CASE WHEN "account_type" = '' THEN 'EPC' ELSE "account_type" END WHERE "kind" = 'epc';--> statement-breakpoint
-- Consultants (architects) and PMCs become one Consultants list with roles
UPDATE "companies" SET "role_ids" = ARRAY[(SELECT "id" FROM "master_items" WHERE "kind" = 'consultantRole' AND "name" = 'Architect' LIMIT 1)] WHERE "kind" = 'consultant';--> statement-breakpoint
UPDATE "companies" SET "kind" = 'consultant', "role_ids" = ARRAY[(SELECT "id" FROM "master_items" WHERE "kind" = 'consultantRole' AND "name" = 'Project management consultant' LIMIT 1)] WHERE "kind" = 'pmc';--> statement-breakpoint
-- Applicators (PA) and distributors (PBA) become Channel partners
UPDATE "companies" SET "kind" = 'partner', "is_applicator" = true WHERE "kind" = 'applicator';--> statement-breakpoint
UPDATE "companies" SET "kind" = 'partner', "is_distributor" = true WHERE "kind" = 'distributor';--> statement-breakpoint
-- A project's consultant and PMC move to its consultants per role
INSERT INTO "project_consultants" ("project_id", "role_id", "company_id")
SELECT "id", (SELECT "id" FROM "master_items" WHERE "kind" = 'consultantRole' AND "name" = 'Architect' LIMIT 1), "consultant_id" FROM "projects" WHERE "consultant_id" IS NOT NULL;--> statement-breakpoint
INSERT INTO "project_consultants" ("project_id", "role_id", "company_id")
SELECT "id", (SELECT "id" FROM "master_items" WHERE "kind" = 'consultantRole' AND "name" = 'Project management consultant' LIMIT 1), "pmc_id" FROM "projects" WHERE "pmc_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "consultant_id";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "pmc_id";