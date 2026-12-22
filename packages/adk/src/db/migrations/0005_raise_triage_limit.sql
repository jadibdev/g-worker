ALTER TABLE "clients" ALTER COLUMN "triage_limit" SET DEFAULT 200;--> statement-breakpoint
UPDATE "clients" SET "triage_limit" = 200 WHERE "triage_limit" = 50;
