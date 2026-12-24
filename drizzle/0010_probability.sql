CREATE TABLE "probability_weights" (
	"key" text PRIMARY KEY NOT NULL,
	"points" double precision DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
