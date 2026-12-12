CREATE TYPE "public"."coach_status" AS ENUM('open', 'dismissed', 'applied');--> statement-breakpoint
CREATE TABLE "coach_findings" (
	"owner_account_id" text NOT NULL,
	"key" text NOT NULL,
	"finding" jsonb NOT NULL,
	"status" "coach_status" DEFAULT 'open' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "coach_findings_owner_account_id_key_pk" PRIMARY KEY("owner_account_id","key")
);
