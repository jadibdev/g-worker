ALTER TABLE "clients" ALTER COLUMN "triage_limit" SET DEFAULT 100;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "triage_day" date;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "scanned_through" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "deleted_usage" ADD COLUMN "triage_day" date;--> statement-breakpoint
-- The lifetime backstop becomes a daily one; every account starts it at zero (triage_day is null).
UPDATE "clients" SET "triage_limit" = 100 WHERE "triage_limit" = 200;
