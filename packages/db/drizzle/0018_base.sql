-- Hand-written: Hedera testnet -> Base Sepolia.
-- Every row that holds a Hedera id ("0.0.x") or a Hedera transaction id is chain-specific and means nothing on Base,
-- so the chain-specific tables are emptied. If the old database held anything worth keeping, reset it instead.
-- decisions is append-only (its triggers reject DELETE and TRUNCATE), so they are switched off for this one clean-up.
ALTER TABLE "decisions" DISABLE TRIGGER "decisions_no_update_delete";--> statement-breakpoint
ALTER TABLE "decisions" DISABLE TRIGGER "decisions_no_truncate";--> statement-breakpoint
DELETE FROM "decisions";--> statement-breakpoint
DELETE FROM "approvals";--> statement-breakpoint
DELETE FROM "intents";--> statement-breakpoint
DELETE FROM "proposals";--> statement-breakpoint
DELETE FROM "cards";--> statement-breakpoint
DELETE FROM "charters";--> statement-breakpoint
DELETE FROM "vaults";--> statement-breakpoint
DELETE FROM "sessions";--> statement-breakpoint
DELETE FROM "auth_nonces";--> statement-breakpoint
DELETE FROM "price_points";--> statement-breakpoint
DELETE FROM "agent_events";--> statement-breakpoint
DELETE FROM "suggestions";--> statement-breakpoint
DELETE FROM "suggestion_runs";--> statement-breakpoint
DELETE FROM "chat_orders";--> statement-breakpoint
DELETE FROM "deploy_attempts";--> statement-breakpoint
ALTER TABLE "decisions" ENABLE TRIGGER "decisions_no_update_delete";--> statement-breakpoint
ALTER TABLE "decisions" ENABLE TRIGGER "decisions_no_truncate";--> statement-breakpoint
-- Hand-written: no HCS any more, so the one exception that let a row get its HCS sequence is gone: strictly append-only again.
CREATE OR REPLACE FUNCTION "decisions_append_only"() RETURNS trigger AS $$
BEGIN
	RAISE EXCEPTION 'decisions is append-only: % is not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
ALTER TABLE "charters" DROP COLUMN "hcs_sequence";--> statement-breakpoint
ALTER TABLE "decisions" DROP COLUMN "hcs_sequence";--> statement-breakpoint
ALTER TABLE "proposals" DROP COLUMN "hcs_sequence";--> statement-breakpoint
ALTER TABLE "approvals" DROP COLUMN "schedule_id";--> statement-breakpoint
ALTER TABLE "approvals" DROP COLUMN "schedule_closed_at";--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "expires_at" timestamp with time zone DEFAULT now() + interval '30 minutes' NOT NULL;--> statement-breakpoint
ALTER TABLE "price_points" RENAME COLUMN "reserve_hbar" TO "reserve_eth";
