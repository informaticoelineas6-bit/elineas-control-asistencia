CREATE TABLE "department_closure" (
	"ancestor_id" uuid NOT NULL,
	"descendant_id" uuid NOT NULL,
	"depth" integer NOT NULL,
	CONSTRAINT "department_closure_ancestor_id_descendant_id_pk" PRIMARY KEY("ancestor_id","descendant_id")
);
--> statement-breakpoint
CREATE TABLE "directory_sync_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mode" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"summary" jsonb,
	"error_message" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "profile_departments" (
	"profile_id" uuid NOT NULL,
	"department_id" uuid NOT NULL,
	"is_head" boolean DEFAULT false NOT NULL,
	"slot" text,
	CONSTRAINT "profile_departments_profile_id_department_id_pk" PRIMARY KEY("profile_id","department_id")
);
--> statement-breakpoint
ALTER TABLE "departments" ADD COLUMN "identity_department_id" text;--> statement-breakpoint
ALTER TABLE "departments" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
ALTER TABLE "departments" ADD COLUMN "synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "departments" ADD COLUMN "source_deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "employment_status" text;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "deactivation_source" text;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "sync_issue" text;--> statement-breakpoint
ALTER TABLE "department_closure" ADD CONSTRAINT "department_closure_ancestor_id_departments_id_fk" FOREIGN KEY ("ancestor_id") REFERENCES "public"."departments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_closure" ADD CONSTRAINT "department_closure_descendant_id_departments_id_fk" FOREIGN KEY ("descendant_id") REFERENCES "public"."departments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_departments" ADD CONSTRAINT "profile_departments_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_departments" ADD CONSTRAINT "profile_departments_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "department_closure_descendant_idx" ON "department_closure" USING btree ("descendant_id");--> statement-breakpoint
CREATE INDEX "directory_sync_runs_started_idx" ON "directory_sync_runs" USING btree ("started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "profile_departments_department_idx" ON "profile_departments" USING btree ("department_id");--> statement-breakpoint
ALTER TABLE "departments" ADD CONSTRAINT "departments_parent_id_departments_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."departments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "departments" ADD CONSTRAINT "departments_identity_department_id_unique" UNIQUE("identity_department_id");