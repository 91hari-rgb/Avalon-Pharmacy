CREATE TABLE "backup_plan" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"enabled" boolean NOT NULL,
	"frequency" text NOT NULL,
	"time" text NOT NULL,
	"weekday" integer NOT NULL,
	"month_day" integer NOT NULL,
	"folders" text[] NOT NULL,
	"saved_at" timestamp with time zone NOT NULL,
	CONSTRAINT "backup_plan_one_row" CHECK ("backup_plan"."id" = 1),
	CONSTRAINT "backup_plan_folders" CHECK (cardinality("backup_plan"."folders") >= 2)
);
--> statement-breakpoint
CREATE TABLE "backup_runs" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "backup_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"trigger" text NOT NULL,
	"file_name" text NOT NULL,
	"size" integer NOT NULL,
	"results" jsonb NOT NULL,
	"error" text,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "backup_runs" ADD CONSTRAINT "backup_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;