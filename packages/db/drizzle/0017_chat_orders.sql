CREATE TYPE "public"."chat_order_status" AS ENUM('pending', 'sending', 'done', 'failed', 'unknown');--> statement-breakpoint
CREATE TABLE "chat_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_account_id" text NOT NULL,
	"side" text NOT NULL,
	"token_id" text NOT NULL,
	"token_symbol" text NOT NULL,
	"amount" text NOT NULL,
	"status" "chat_order_status" DEFAULT 'pending' NOT NULL,
	"tx_id" text,
	"tx_status" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"settled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "chat_orders_owner_created" ON "chat_orders" USING btree ("owner_account_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_orders_owner_open" ON "chat_orders" USING btree ("owner_account_id") WHERE "chat_orders"."status" in ('pending', 'sending', 'unknown');