CREATE TABLE "worker_ticks" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"duration_ms" integer NOT NULL,
	"vaults_read" integer NOT NULL,
	"decisions" integer NOT NULL,
	"error" text
);
--> statement-breakpoint
CREATE INDEX "worker_ticks_at" ON "worker_ticks" USING btree ("at");