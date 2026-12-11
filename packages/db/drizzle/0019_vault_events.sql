CREATE TABLE "vault_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"vault" text NOT NULL,
	"block_number" bigint NOT NULL,
	"log_index" integer NOT NULL,
	"tx_hash" text NOT NULL,
	"kind" text NOT NULL,
	"args" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vault_scans" (
	"vault" text PRIMARY KEY NOT NULL,
	"last_block" bigint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "vaults" ADD COLUMN "deploy_block" bigint;--> statement-breakpoint
CREATE UNIQUE INDEX "vault_events_position" ON "vault_events" USING btree ("vault","block_number","log_index");