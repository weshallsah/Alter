ALTER TYPE "public"."card_status" ADD VALUE 'pending_allow';--> statement-breakpoint
CREATE TABLE "auth_nonces" (
	"nonce" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vaults" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_account_id" text NOT NULL,
	"owner_evm" text NOT NULL,
	"contract_id" text NOT NULL,
	"address" text NOT NULL,
	"deploy_tx" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vaults_owner_account_id_unique" UNIQUE("owner_account_id")
);
--> statement-breakpoint
ALTER TABLE "charters" DROP CONSTRAINT "charters_version_unique";--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "owner_account_id" text;--> statement-breakpoint
ALTER TABLE "cards" ADD COLUMN "owner_account_id" text;--> statement-breakpoint
ALTER TABLE "charters" ADD COLUMN "owner_account_id" text;--> statement-breakpoint
-- Existing rows belonged to the single demo owner; migrate.ts passes OWNER_ACCOUNT_ID as alter.owner_account_id.
UPDATE "cards" SET "owner_account_id" = nullif(current_setting('alter.owner_account_id', true), '');--> statement-breakpoint
UPDATE "charters" SET "owner_account_id" = nullif(current_setting('alter.owner_account_id', true), '');--> statement-breakpoint
UPDATE "approvals" SET "owner_account_id" = "cards"."owner_account_id" FROM "intents", "cards" WHERE "approvals"."intent_id" = "intents"."id" AND "intents"."card_id" = "cards"."id";--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM "cards" WHERE "owner_account_id" IS NULL)
		OR EXISTS (SELECT 1 FROM "charters" WHERE "owner_account_id" IS NULL)
		OR EXISTS (SELECT 1 FROM "approvals" WHERE "owner_account_id" IS NULL) THEN
		RAISE EXCEPTION 'existing cards, charters or approvals need an owner: set OWNER_ACCOUNT_ID and run the migration again';
	END IF;
END $$;--> statement-breakpoint
ALTER TABLE "approvals" ALTER COLUMN "owner_account_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "cards" ALTER COLUMN "owner_account_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "charters" ALTER COLUMN "owner_account_id" SET NOT NULL;--> statement-breakpoint
UPDATE "cards" SET "status" = 'paused' WHERE "status" = 'armed' AND "id" NOT IN (
	SELECT DISTINCT ON ("owner_account_id", "action"->>'tokenOut') "id" FROM "cards" WHERE "status" = 'armed'
	ORDER BY "owner_account_id", "action"->>'tokenOut', "updated_at" DESC
);--> statement-breakpoint
CREATE UNIQUE INDEX "cards_owner_armed_token" ON "cards" USING btree ("owner_account_id",("action"->>'tokenOut')) WHERE "cards"."status" = 'armed';--> statement-breakpoint
ALTER TABLE "charters" ADD CONSTRAINT "charters_owner_version_unique" UNIQUE("owner_account_id","version");
