ALTER TABLE "opportunities" ADD COLUMN "spec_handled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "duration_months" double precision;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "exec_start" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "tripartite" boolean;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "tech_service" boolean;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "balance_of_id" integer;