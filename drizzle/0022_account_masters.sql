ALTER TABLE "companies" ADD COLUMN "head_office" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "regional_office" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "turnover_cr" double precision;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "architect_id" integer;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "pmc_id" integer;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_architect_id_companies_id_fk" FOREIGN KEY ("architect_id") REFERENCES "public"."companies"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_pmc_id_companies_id_fk" FOREIGN KEY ("pmc_id") REFERENCES "public"."companies"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Architect / PMC move from the consultant-role links to their own project fields
UPDATE "projects" p SET "architect_id" = pc."company_id" FROM "project_consultants" pc JOIN "master_items" r ON r."id" = pc."role_id"
WHERE pc."project_id" = p."id" AND lower(r."name") = 'architect';--> statement-breakpoint
UPDATE "projects" p SET "pmc_id" = pc."company_id" FROM "project_consultants" pc JOIN "master_items" r ON r."id" = pc."role_id"
WHERE pc."project_id" = p."id" AND lower(r."name") = 'project management consultant';--> statement-breakpoint
-- The Consultants directory merges into Accounts (type from the consultant's roles)
UPDATE "companies" c SET "kind" = 'account', "account_type" = CASE
  WHEN EXISTS (SELECT 1 FROM "master_items" r WHERE r."id" = ANY(c."role_ids") AND lower(r."name") = 'architect') THEN 'Architect'
  WHEN EXISTS (SELECT 1 FROM "master_items" r WHERE r."id" = ANY(c."role_ids") AND lower(r."name") = 'project management consultant') THEN 'PMC'
  ELSE 'Consultant' END
WHERE c."kind" = 'consultant';
