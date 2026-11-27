CREATE TABLE "activities" (
	"user_id" text NOT NULL,
	"id" text NOT NULL,
	"category" text,
	"type" text,
	"status" text,
	"description" text,
	"thread_id" text,
	"email_id" text,
	"draft_id" text,
	"sender" text,
	"subject" text,
	"body" text,
	"draft_body" text,
	"missing_context" text,
	"requirements" jsonb,
	"context_history" jsonb,
	"attachments" jsonb,
	"rfc_message_id" text,
	"is_sent" boolean,
	"sent_at" timestamp with time zone,
	"trace" jsonb,
	"timestamp" timestamp with time zone DEFAULT now() NOT NULL,
	"extra" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "activities_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "cabinet_files" (
	"user_id" text NOT NULL,
	"id" text NOT NULL,
	"name" text NOT NULL,
	"storage_name" text NOT NULL,
	"size" integer,
	"type" text,
	"description" text,
	"content_excerpt" text,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"extra" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "cabinet_files_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "client_credentials" (
	"user_id" text PRIMARY KEY NOT NULL,
	"encrypted_refresh_token" text NOT NULL,
	"key_version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clients" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text,
	"name" text,
	"status" text,
	"worker_active" boolean DEFAULT true NOT NULL,
	"agent_active" boolean,
	"has_refresh_token" boolean DEFAULT false NOT NULL,
	"tone" text,
	"representation_mode" text,
	"categories" jsonb,
	"business_context" jsonb,
	"worker_identity" jsonb,
	"learned_rules" jsonb,
	"cabinet" text[],
	"drafted_threads" text[],
	"drafts_created" integer DEFAULT 0 NOT NULL,
	"drafts_sent" integer DEFAULT 0 NOT NULL,
	"emails_analyzed" integer DEFAULT 0 NOT NULL,
	"scan_status" text,
	"scan_progress" integer,
	"scan_locked_at" timestamp with time zone,
	"scan_completed_at" timestamp with time zone,
	"history_id" text,
	"watch_expiration" timestamp with time zone,
	"sync_lease_until" timestamp with time zone,
	"last_heartbeat" timestamp with time zone,
	"extra" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contacts" (
	"user_id" text NOT NULL,
	"email" text NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "contacts_user_id_email_pk" PRIMARY KEY("user_id","email")
);
--> statement-breakpoint
CREATE TABLE "pending_drafts" (
	"user_id" text NOT NULL,
	"draft_id" text NOT NULL,
	"message_id" text,
	"thread_id" text,
	"subject" text,
	"rfc_message_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"extra" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "pending_drafts_user_id_draft_id_pk" PRIMARY KEY("user_id","draft_id")
);
--> statement-breakpoint
CREATE TABLE "processed_messages" (
	"user_id" text NOT NULL,
	"message_id" text NOT NULL,
	"thread_id" text,
	"status" text DEFAULT 'processing' NOT NULL,
	"locked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_expires_at" timestamp with time zone DEFAULT now() + interval '5 minutes' NOT NULL,
	"retry_count" integer DEFAULT 0 NOT NULL,
	"gmail_draft_id" text,
	"last_error" text,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "processed_messages_user_id_message_id_pk" PRIMARY KEY("user_id","message_id")
);
--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_user_id_clients_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cabinet_files" ADD CONSTRAINT "cabinet_files_user_id_clients_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_credentials" ADD CONSTRAINT "client_credentials_user_id_clients_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_user_id_clients_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_drafts" ADD CONSTRAINT "pending_drafts_user_id_clients_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processed_messages" ADD CONSTRAINT "processed_messages_user_id_clients_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_activities_user_timestamp" ON "activities" USING btree ("user_id","timestamp" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_activities_user_thread" ON "activities" USING btree ("user_id","thread_id");--> statement-breakpoint
CREATE INDEX "idx_clients_active_worker" ON "clients" USING btree ("status","worker_active","has_refresh_token");--> statement-breakpoint
CREATE INDEX "idx_processed_messages_lease" ON "processed_messages" USING btree ("user_id","status","lease_expires_at");