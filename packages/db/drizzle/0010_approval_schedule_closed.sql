ALTER TABLE "approvals" ADD COLUMN "schedule_closed_at" timestamp with time zone;--> statement-breakpoint
-- Hand-written: only turned-down asks with a schedule are left open, so the worker checks each one once more.
UPDATE "approvals" SET "schedule_closed_at" = coalesce("decided_at", "created_at") WHERE "status" = 'approved' OR "schedule_id" IS NULL;
