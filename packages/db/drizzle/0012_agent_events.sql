CREATE TABLE "agent_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"tick_id" uuid NOT NULL,
	"owner_account_id" text,
	"vault" text,
	"card_id" uuid,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"ms" integer,
	"detail" jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX "agent_events_owner_at" ON "agent_events" USING btree ("owner_account_id","at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "agent_events_at" ON "agent_events" USING btree ("at" DESC NULLS LAST);