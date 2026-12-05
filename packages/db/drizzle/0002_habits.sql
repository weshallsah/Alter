ALTER TYPE "public"."card_status" ADD VALUE 'rejected';--> statement-breakpoint
ALTER TABLE "cards" ADD COLUMN "habit" jsonb;--> statement-breakpoint
ALTER TABLE "cards" ADD COLUMN "evidence_hash" text;--> statement-breakpoint
ALTER TABLE "cards" ADD COLUMN "seeded" boolean DEFAULT false NOT NULL;