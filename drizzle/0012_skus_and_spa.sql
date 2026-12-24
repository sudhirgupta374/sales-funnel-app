CREATE TABLE "spas" (
	"id" serial PRIMARY KEY NOT NULL,
	"opportunity_id" integer NOT NULL,
	"revision" integer NOT NULL,
	"data" jsonb NOT NULL,
	"total_l" double precision DEFAULT 0 NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "products_name_lower";--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "sap_customer_code" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "product_lines" ADD COLUMN "pack_size" double precision DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "product_lines" ADD COLUMN "sku_check" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "sap_code" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "pack_type" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "pack_size" double precision DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "spas" ADD CONSTRAINT "spas_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spas" ADD CONSTRAINT "spas_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "spas_opportunity_revision" ON "spas" USING btree ("opportunity_id","revision");--> statement-breakpoint
CREATE UNIQUE INDEX "products_sap_code" ON "products" USING btree ("sap_code");--> statement-breakpoint
CREATE INDEX "products_name" ON "products" USING btree ("name");