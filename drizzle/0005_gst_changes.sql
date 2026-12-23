CREATE TABLE "gst_changes" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "gst_changes_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"from_bps" integer NOT NULL,
	"to_bps" integer NOT NULL,
	"hsn" text,
	"name" text,
	"except" integer[] NOT NULL,
	"adjust_prices" boolean NOT NULL,
	"starts_on" date NOT NULL,
	"note" text,
	"applied_at" timestamp with time zone,
	"done" jsonb,
	"undone_at" timestamp with time zone,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gst_changes_rates_valid" CHECK ("gst_changes"."to_bps" between 0 and 10000 and "gst_changes"."from_bps" <> "gst_changes"."to_bps")
);
--> statement-breakpoint
ALTER TABLE "shop" ADD COLUMN "gst_rates" integer[] DEFAULT '{0,500,1800,4000}' NOT NULL;--> statement-breakpoint
ALTER TABLE "gst_changes" ADD CONSTRAINT "gst_changes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;