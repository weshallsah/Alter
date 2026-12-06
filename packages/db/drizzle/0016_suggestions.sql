CREATE TYPE "public"."suggestion_status" AS ENUM('pending', 'accepted', 'dismissed', 'expired');--> statement-breakpoint
CREATE TABLE "suggestion_runs" (
	"owner_account_id" text PRIMARY KEY NOT NULL,
	"ran_at" timestamp with time zone NOT NULL,
	"detail" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "suggestions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_account_id" text NOT NULL,
	"token_id" text NOT NULL,
	"side" text NOT NULL,
	"conditions" jsonb NOT NULL,
	"action" jsonb NOT NULL,
	"evidence" jsonb NOT NULL,
	"rule_key" text NOT NULL,
	"status" "suggestion_status" DEFAULT 'pending' NOT NULL,
	"card_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"refreshed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "suggestions" ADD CONSTRAINT "suggestions_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "suggestions_owner_status" ON "suggestions" USING btree ("owner_account_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "suggestions_owner_rule_pending" ON "suggestions" USING btree ("owner_account_id","rule_key") WHERE "suggestions"."status" = 'pending';