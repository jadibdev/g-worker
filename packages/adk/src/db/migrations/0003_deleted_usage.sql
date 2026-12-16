CREATE TABLE "deleted_usage" (
	"fingerprint" text PRIMARY KEY NOT NULL,
	"emails_used" integer NOT NULL,
	"emails_triaged" integer NOT NULL,
	"redrafts_used" integer NOT NULL,
	"inference_claimed" boolean NOT NULL
);
