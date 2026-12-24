CREATE TABLE "store_moves" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "store_moves_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"batch_id" integer NOT NULL,
	"change" integer NOT NULL,
	"left" integer NOT NULL,
	"why" text NOT NULL,
	"moved_on" date NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_moves_valid" CHECK ("store_moves"."change" <> 0 and "store_moves"."left" >= 0)
);
--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "abha" text;--> statement-breakpoint
ALTER TABLE "medicines" ADD COLUMN "shelf_level" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "customer_abha" text;--> statement-breakpoint
ALTER TABLE "store_moves" ADD CONSTRAINT "store_moves_batch_id_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_moves" ADD CONSTRAINT "store_moves_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "store_moves_batch" ON "store_moves" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "sales_abha" ON "sales" USING btree ("customer_abha");--> statement-breakpoint
INSERT INTO "store_moves" ("batch_id", "change", "left", "why", "moved_on") SELECT "id", "store_room", "store_room", 'opening', (now() at time zone 'Asia/Kolkata')::date FROM "batches" WHERE "store_room" > 0 ORDER BY "id";
