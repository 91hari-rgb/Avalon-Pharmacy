ALTER TABLE "batches" ADD COLUMN "rack" text;--> statement-breakpoint
ALTER TABLE "batches" ADD COLUMN "store_room" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "batches" ADD CONSTRAINT "batches_store_room" CHECK ("batches"."store_room" between 0 and "batches"."quantity");