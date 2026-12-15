ALTER TABLE "clients" ADD COLUMN "redraft_limit" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "redrafts_used" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "inference_claimed" boolean DEFAULT false NOT NULL;
