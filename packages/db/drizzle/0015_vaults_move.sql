ALTER TABLE "vaults" ADD COLUMN "previous_contract_id" text;--> statement-breakpoint
ALTER TABLE "vaults" ADD COLUMN "previous_address" text;--> statement-breakpoint
ALTER TABLE "vaults" ADD COLUMN "move_calls" jsonb;