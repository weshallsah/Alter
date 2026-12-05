CREATE TABLE "deploy_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"contract_id" text,
	"address" text
);
--> statement-breakpoint
CREATE TABLE "rate_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"count" integer NOT NULL,
	"reset_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "deploy_attempts_started_at" ON "deploy_attempts" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "deploy_attempts_account" ON "deploy_attempts" USING btree ("account_id","started_at");--> statement-breakpoint
-- Vaults made before this table existed still count against the daily deploy budget.
INSERT INTO "deploy_attempts" ("account_id", "started_at", "status", "contract_id", "address") SELECT "owner_account_id", "created_at", 'saved', "contract_id", "address" FROM "vaults";
