ALTER TABLE "clients" ADD COLUMN "email_allowance" integer DEFAULT 15 NOT NULL;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "emails_used" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "processed_messages" ADD COLUMN "allowance_counted" boolean DEFAULT false NOT NULL;
