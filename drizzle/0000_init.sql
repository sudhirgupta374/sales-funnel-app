CREATE TABLE "accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_id" integer NOT NULL,
	"name" text NOT NULL,
	"account_type" text DEFAULT '' NOT NULL,
	"coverage" text DEFAULT '' NOT NULL,
	"state" text DEFAULT '' NOT NULL,
	"city" text DEFAULT '' NOT NULL,
	"ho_location" text DEFAULT '' NOT NULL,
	"ro_location" text DEFAULT '' NOT NULL,
	"focused_sector" text DEFAULT '' NOT NULL,
	"annual_turnover_cr" double precision,
	"contracts_name" text DEFAULT '' NOT NULL,
	"contracts_phone" text DEFAULT '' NOT NULL,
	"contracts_email" text DEFAULT '' NOT NULL,
	"purchase_name" text DEFAULT '' NOT NULL,
	"purchase_phone" text DEFAULT '' NOT NULL,
	"purchase_email" text DEFAULT '' NOT NULL,
	"design_name" text DEFAULT '' NOT NULL,
	"design_phone" text DEFAULT '' NOT NULL,
	"design_email" text DEFAULT '' NOT NULL,
	"remarks" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "channel_partners" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_id" integer NOT NULL,
	"name" text NOT NULL,
	"partner_type" text DEFAULT '' NOT NULL,
	"state" text DEFAULT '' NOT NULL,
	"city" text DEFAULT '' NOT NULL,
	"ho_location" text DEFAULT '' NOT NULL,
	"major_segment" text DEFAULT '' NOT NULL,
	"annual_turnover_l" double precision,
	"annual_potential_l" double precision,
	"ly_sales_l" double precision,
	"cy_plan_l" double precision,
	"ytd_sales_l" double precision,
	"contact1_name" text DEFAULT '' NOT NULL,
	"contact1_phone" text DEFAULT '' NOT NULL,
	"contact2_name" text DEFAULT '' NOT NULL,
	"contact2_phone" text DEFAULT '' NOT NULL,
	"remarks" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deal_activity" (
	"id" serial PRIMARY KEY NOT NULL,
	"deal_id" integer NOT NULL,
	"user_id" integer,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"note" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deals" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_id" integer NOT NULL,
	"account_id" integer,
	"client_name" text DEFAULT '' NOT NULL,
	"project_name" text NOT NULL,
	"state" text DEFAULT '' NOT NULL,
	"city" text DEFAULT '' NOT NULL,
	"project_type" text DEFAULT '' NOT NULL,
	"project_cost_cr" double precision,
	"project_category" text DEFAULT '' NOT NULL,
	"business_segment" text DEFAULT '' NOT NULL,
	"sub_segment" text DEFAULT '' NOT NULL,
	"consultant" text DEFAULT '' NOT NULL,
	"pmc" text DEFAULT '' NOT NULL,
	"project_status" text DEFAULT '' NOT NULL,
	"spec_status" text DEFAULT '' NOT NULL,
	"competitors" text DEFAULT '' NOT NULL,
	"sales_status" text DEFAULT 'IN-PROCESS' NOT NULL,
	"epc_contractor" text DEFAULT '' NOT NULL,
	"applicator" text DEFAULT '' NOT NULL,
	"distributor" text DEFAULT '' NOT NULL,
	"product_segment" text DEFAULT '' NOT NULL,
	"product_name" text DEFAULT '' NOT NULL,
	"area_of_application" text DEFAULT '' NOT NULL,
	"qty" double precision,
	"unit" text DEFAULT '' NOT NULL,
	"material_value_l" double precision DEFAULT 0 NOT NULL,
	"expected_conv" text DEFAULT '' NOT NULL,
	"probability" double precision,
	"remarks" text DEFAULT '' NOT NULL,
	"contact_person" text DEFAULT '' NOT NULL,
	"contact_number" text DEFAULT '' NOT NULL,
	"outcome_month" text DEFAULT '' NOT NULL,
	"quotation_value_l" double precision,
	"our_position" text DEFAULT '' NOT NULL,
	"won_lost_against" text DEFAULT '' NOT NULL,
	"competitor_position" text DEFAULT '' NOT NULL,
	"reason1" text DEFAULT '' NOT NULL,
	"reason2" text DEFAULT '' NOT NULL,
	"reason3" text DEFAULT '' NOT NULL,
	"outcome_remarks" text DEFAULT '' NOT NULL,
	"must_win" boolean DEFAULT false NOT NULL,
	"support_required" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" serial PRIMARY KEY NOT NULL,
	"deal_id" integer NOT NULL,
	"product_name" text DEFAULT '' NOT NULL,
	"material_qty" double precision DEFAULT 0 NOT NULL,
	"material_unit" text DEFAULT '' NOT NULL,
	"price_per_unit" double precision DEFAULT 0 NOT NULL,
	"billed_qty" double precision DEFAULT 0 NOT NULL,
	"cy_proj_qty" double precision DEFAULT 0 NOT NULL,
	"next3_proj_qty" double precision DEFAULT 0 NOT NULL,
	"remarks" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"family" text DEFAULT '' NOT NULL,
	"category" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "products_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" text DEFAULT 'sales' NOT NULL,
	"region" text DEFAULT '' NOT NULL,
	"cluster" text DEFAULT '' NOT NULL,
	"territory" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_partners" ADD CONSTRAINT "channel_partners_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_activity" ADD CONSTRAINT "deal_activity_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_activity" ADD CONSTRAINT "deal_activity_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activity_deal" ON "deal_activity" USING btree ("deal_id");--> statement-breakpoint
CREATE INDEX "deals_owner" ON "deals" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "deals_status" ON "deals" USING btree ("sales_status");--> statement-breakpoint
CREATE INDEX "deals_account" ON "deals" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "orders_deal" ON "orders" USING btree ("deal_id");--> statement-breakpoint
CREATE INDEX "sessions_user" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_lower" ON "users" USING btree (lower("email"));