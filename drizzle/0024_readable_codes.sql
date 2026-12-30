ALTER TABLE "companies" ADD COLUMN "code" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "code" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "code" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "opp_seq" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "companies_code" ON "companies" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "opportunities_code" ON "opportunities" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "projects_code" ON "projects" USING btree ("code");--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS "account_code_seq";--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS "partner_code_seq";--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS "project_code_seq";--> statement-breakpoint
-- Existing rows get codes in the order they were added
UPDATE "companies" c SET "code" = x.code FROM (
  SELECT "id", CASE WHEN "kind" = 'partner' THEN 'CP-' ELSE 'AC-' END || lpad((row_number() OVER (PARTITION BY "kind" = 'partner' ORDER BY "created_at", "id"))::text, 5, '0') AS code
  FROM "companies") x WHERE x."id" = c."id";--> statement-breakpoint
UPDATE "projects" p SET "code" = x.code FROM (
  SELECT "id", 'PR-' || lpad((row_number() OVER (ORDER BY "created_at", "id"))::text, 5, '0') AS code FROM "projects") x WHERE x."id" = p."id";--> statement-breakpoint
UPDATE "opportunities" o SET "code" = p."code" || '/' || lpad(x.n::text, 2, '0') FROM (
  SELECT "id", "project_id", row_number() OVER (PARTITION BY "project_id" ORDER BY "id") AS n FROM "opportunities") x
  JOIN "projects" p ON p."id" = x."project_id" WHERE x."id" = o."id";--> statement-breakpoint
UPDATE "projects" p SET "opp_seq" = (SELECT count(*) FROM "opportunities" o WHERE o."project_id" = p."id");--> statement-breakpoint
SELECT setval('account_code_seq', greatest(1, (SELECT count(*) FROM "companies" WHERE "kind" <> 'partner')), (SELECT count(*) FROM "companies" WHERE "kind" <> 'partner') > 0);--> statement-breakpoint
SELECT setval('partner_code_seq', greatest(1, (SELECT count(*) FROM "companies" WHERE "kind" = 'partner')), (SELECT count(*) FROM "companies" WHERE "kind" = 'partner') > 0);--> statement-breakpoint
SELECT setval('project_code_seq', greatest(1, (SELECT count(*) FROM "projects")), (SELECT count(*) FROM "projects") > 0);--> statement-breakpoint
-- New rows: the database sets the code, whatever part of the app adds them
CREATE OR REPLACE FUNCTION "set_company_code"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."code" IS NULL THEN
    NEW."code" := CASE WHEN NEW."kind" = 'partner' THEN 'CP-' || lpad(nextval('partner_code_seq')::text, 5, '0')
                       ELSE 'AC-' || lpad(nextval('account_code_seq')::text, 5, '0') END;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "companies_code" BEFORE INSERT ON "companies" FOR EACH ROW EXECUTE FUNCTION "set_company_code"();--> statement-breakpoint
CREATE OR REPLACE FUNCTION "set_project_code"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."code" IS NULL THEN NEW."code" := 'PR-' || lpad(nextval('project_code_seq')::text, 5, '0'); END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "projects_code" BEFORE INSERT ON "projects" FOR EACH ROW EXECUTE FUNCTION "set_project_code"();--> statement-breakpoint
CREATE OR REPLACE FUNCTION "set_opportunity_code"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE n integer; pc text;
BEGIN
  IF NEW."code" IS NULL THEN
    UPDATE "projects" SET "opp_seq" = "opp_seq" + 1 WHERE "id" = NEW."project_id" RETURNING "opp_seq", "code" INTO n, pc;
    NEW."code" := pc || '/' || lpad(n::text, 2, '0');
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "opportunities_code" BEFORE INSERT ON "opportunities" FOR EACH ROW EXECUTE FUNCTION "set_opportunity_code"();
