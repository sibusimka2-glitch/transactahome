CREATE TABLE "otp_codes" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"channel" text NOT NULL,
	"code" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"phone" text,
	"role" text DEFAULT 'individual' NOT NULL,
	"capabilities" text[] DEFAULT ARRAY['buyer']::text[] NOT NULL,
	"verification_tier" integer DEFAULT 0 NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"phone_verified" boolean DEFAULT false NOT NULL,
	"popia_consent_at" timestamp with time zone,
	"avatar_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_canonical_check" CHECK ("users"."email" = lower(trim("users"."email"))),
	CONSTRAINT "users_email_format_check" CHECK ("users"."email" ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$')
);
--> statement-breakpoint
CREATE TABLE "favorites" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"listing_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "listings" (
	"id" text PRIMARY KEY NOT NULL,
	"seller_id" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"street_address" text,
	"suburb" text NOT NULL,
	"city" text NOT NULL,
	"province" text DEFAULT 'Gauteng' NOT NULL,
	"postal_code" text,
	"latitude" real,
	"longitude" real,
	"property_type" text NOT NULL,
	"erf_size" integer NOT NULL,
	"floor_size" integer,
	"beds" integer NOT NULL,
	"baths" real NOT NULL,
	"garages" integer DEFAULT 0 NOT NULL,
	"is_sectional_title" boolean DEFAULT false NOT NULL,
	"asking_price" integer NOT NULL,
	"monthly_levy" integer,
	"monthly_rates" integer,
	"description" text,
	"features" jsonb DEFAULT '{}'::jsonb,
	"marital_status" text,
	"cover_photo_url" text,
	"photo_count" integer DEFAULT 0 NOT NULL,
	"has_tour" boolean DEFAULT false NOT NULL,
	"compliance_score" integer DEFAULT 0,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "media_assets" (
	"id" text PRIMARY KEY NOT NULL,
	"listing_id" text NOT NULL,
	"url" text NOT NULL,
	"storage_key" text,
	"asset_type" text DEFAULT 'photo' NOT NULL,
	"room_label" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_cover" boolean DEFAULT false NOT NULL,
	"vision_tags" text[] DEFAULT '{}',
	"vision_room_type" text,
	"quality_flag" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "saved_searches" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"suburb" text,
	"price_min" integer,
	"price_max" integer,
	"beds_min" integer,
	"property_type" text,
	"features" text,
	"alerts_enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tour_hotspots" (
	"id" text PRIMARY KEY NOT NULL,
	"room_id" text NOT NULL,
	"target_room_id" text NOT NULL,
	"yaw" real NOT NULL,
	"pitch" real NOT NULL,
	"label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tour_rooms" (
	"id" text PRIMARY KEY NOT NULL,
	"listing_id" text NOT NULL,
	"panorama_asset_id" text NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_start" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tour_scenes" (
	"id" text PRIMARY KEY NOT NULL,
	"listing_id" text NOT NULL,
	"room_name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_start" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"source_video_key" text NOT NULL,
	"splat_file_key" text,
	"north_heading" real,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tour_views" (
	"id" text PRIMARY KEY NOT NULL,
	"listing_id" text NOT NULL,
	"viewer_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "viewing_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"listing_id" text NOT NULL,
	"buyer_id" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"preferred_date" text NOT NULL,
	"preferred_time" text NOT NULL,
	"message" text,
	"confirmed_date" text,
	"confirmed_time" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "compliance_items" (
	"id" text PRIMARY KEY NOT NULL,
	"listing_id" text NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"description" text,
	"required" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'not_started' NOT NULL,
	"category" text DEFAULT 'always_required' NOT NULL,
	"condition" text,
	"why" text,
	"issuer" text,
	"typical_cost" text,
	"typical_turnaround" text,
	"document_id" text,
	"document_url" text,
	"vision_triage_result" text,
	"vision_triage_message" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "verification_records" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"tier" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"provider" text DEFAULT 'mock' NOT NULL,
	"session_id" text,
	"document_type" text,
	"document_number" text,
	"id_file_key" text,
	"selfie_file_key" text,
	"proof_document_type" text,
	"proof_file_key" text,
	"message" text,
	"submitted_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" text PRIMARY KEY NOT NULL,
	"case_id" text NOT NULL,
	"event_type" text NOT NULL,
	"description" text NOT NULL,
	"milestone" boolean DEFAULT false NOT NULL,
	"stage" text,
	"created_by" text NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bond_applications" (
	"id" text PRIMARY KEY NOT NULL,
	"case_id" text NOT NULL,
	"buyer_id" text NOT NULL,
	"loan_amount" bigint NOT NULL,
	"deposit_amount" bigint DEFAULT 0 NOT NULL,
	"property_value" bigint NOT NULL,
	"income_monthly" bigint NOT NULL,
	"expenses_monthly" bigint NOT NULL,
	"employment_type" text DEFAULT 'employed' NOT NULL,
	"employment_duration_months" integer DEFAULT 12 NOT NULL,
	"term_months" integer DEFAULT 240 NOT NULL,
	"status" text DEFAULT 'submitted' NOT NULL,
	"origination_mode" text DEFAULT 'app_led' NOT NULL,
	"escalation_status" text DEFAULT 'not_escalated' NOT NULL,
	"complexity_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"document_assessment" jsonb,
	"escalation_initiated_by" text,
	"escalated_at" timestamp with time zone,
	"lender_retry_attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "case_archives" (
	"id" text PRIMARY KEY NOT NULL,
	"case_id" text NOT NULL,
	"user_id" text NOT NULL,
	"archived_at" timestamp with time zone DEFAULT now() NOT NULL,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"retain_until" timestamp with time zone,
	"retention_reason" text
);
--> statement-breakpoint
CREATE TABLE "case_documents" (
	"id" text PRIMARY KEY NOT NULL,
	"case_id" text NOT NULL,
	"label" text NOT NULL,
	"document_type" text NOT NULL,
	"storage_key" text NOT NULL,
	"url" text NOT NULL,
	"uploaded_by" text NOT NULL,
	"visible_to_roles" text[] DEFAULT '{"seller","buyer","transfer_attorney","bond_attorney","admin"}',
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "case_issues" (
	"id" text PRIMARY KEY NOT NULL,
	"case_id" text NOT NULL,
	"raised_by_user_id" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "case_parties" (
	"id" text PRIMARY KEY NOT NULL,
	"case_id" text NOT NULL,
	"role" text NOT NULL,
	"user_id" text,
	"name" text NOT NULL,
	"email" text,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "case_tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"case_id" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"assigned_role" text NOT NULL,
	"assigned_user_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"lane" text NOT NULL,
	"due_date" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"depends_on" text[] DEFAULT '{}',
	"notes" text,
	"target_days" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cases" (
	"id" text PRIMARY KEY NOT NULL,
	"listing_id" text NOT NULL,
	"offer_id" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"stage" text DEFAULT 'offer_submitted' NOT NULL,
	"bond_application_status" text DEFAULT 'not_started' NOT NULL,
	"health_status" text DEFAULT 'on_track' NOT NULL,
	"health_reset_grace_until" timestamp with time zone,
	"suspensive_deadline" text,
	"clause_72_expires_at" timestamp with time zone,
	"competing_case_id" text,
	"clause_72_resolution" text,
	"clause_72_resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clearance_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"case_id" text NOT NULL,
	"clearance_type" text NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"figures_amount" bigint,
	"figures_received_at" timestamp with time zone,
	"payment_confirmed_at" timestamp with time zone,
	"certificate_url" text,
	"certificate_file_key" text,
	"municipality_reference" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lender_offers" (
	"id" text PRIMARY KEY NOT NULL,
	"application_id" text NOT NULL,
	"case_id" text NOT NULL,
	"lender_code" text NOT NULL,
	"lender_name" text NOT NULL,
	"status" text NOT NULL,
	"approved_amount" bigint,
	"interest_rate" numeric(6, 4),
	"term_months" integer,
	"monthly_payment" bigint,
	"conditions" text,
	"decline_reason" text,
	"buyer_accepted" boolean DEFAULT false NOT NULL,
	"progress_stage" text DEFAULT 'received' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lender_users" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"lender_code" text NOT NULL,
	"bank_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "offers" (
	"id" text PRIMARY KEY NOT NULL,
	"listing_id" text NOT NULL,
	"buyer_id" text NOT NULL,
	"seller_id" text NOT NULL,
	"case_id" text,
	"parent_offer_id" text,
	"version" integer DEFAULT 1 NOT NULL,
	"proposed_by" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"offer_price" integer NOT NULL,
	"deposit_amount" integer NOT NULL,
	"finance_type" text NOT NULL,
	"bond_amount" integer,
	"occupation_date" text NOT NULL,
	"occupational_rent" integer,
	"suspensive_conditions" text,
	"fixtures_list" text,
	"has_72_hour_clause" boolean DEFAULT false NOT NULL,
	"message" text,
	"signed_document_url" text,
	"decline_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"message" text NOT NULL,
	"read" boolean DEFAULT false NOT NULL,
	"case_id" text,
	"task_id" text,
	"listing_id" text,
	"action_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "suburb_market_stats" (
	"id" text PRIMARY KEY NOT NULL,
	"suburb" text NOT NULL,
	"median_sale_price" integer NOT NULL,
	"price_per_sqm" integer NOT NULL,
	"sales_volume" integer NOT NULL,
	"avg_days_to_sale" integer NOT NULL,
	"price_history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"data_source" text DEFAULT 'mock' NOT NULL,
	"as_of" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suburb_market_stats_suburb_unique" UNIQUE("suburb")
);
--> statement-breakpoint
ALTER TABLE "otp_codes" ADD CONSTRAINT "otp_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listings" ADD CONSTRAINT "listings_seller_id_users_id_fk" FOREIGN KEY ("seller_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_searches" ADD CONSTRAINT "saved_searches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tour_hotspots" ADD CONSTRAINT "tour_hotspots_room_id_tour_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."tour_rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tour_hotspots" ADD CONSTRAINT "tour_hotspots_target_room_id_tour_rooms_id_fk" FOREIGN KEY ("target_room_id") REFERENCES "public"."tour_rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tour_rooms" ADD CONSTRAINT "tour_rooms_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tour_rooms" ADD CONSTRAINT "tour_rooms_panorama_asset_id_media_assets_id_fk" FOREIGN KEY ("panorama_asset_id") REFERENCES "public"."media_assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tour_scenes" ADD CONSTRAINT "tour_scenes_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tour_views" ADD CONSTRAINT "tour_views_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tour_views" ADD CONSTRAINT "tour_views_viewer_id_users_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "viewing_requests" ADD CONSTRAINT "viewing_requests_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "viewing_requests" ADD CONSTRAINT "viewing_requests_buyer_id_users_id_fk" FOREIGN KEY ("buyer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compliance_items" ADD CONSTRAINT "compliance_items_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_records" ADD CONSTRAINT "verification_records_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bond_applications" ADD CONSTRAINT "bond_applications_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bond_applications" ADD CONSTRAINT "bond_applications_buyer_id_users_id_fk" FOREIGN KEY ("buyer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_archives" ADD CONSTRAINT "case_archives_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_archives" ADD CONSTRAINT "case_archives_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_documents" ADD CONSTRAINT "case_documents_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_documents" ADD CONSTRAINT "case_documents_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_issues" ADD CONSTRAINT "case_issues_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_issues" ADD CONSTRAINT "case_issues_raised_by_user_id_users_id_fk" FOREIGN KEY ("raised_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_parties" ADD CONSTRAINT "case_parties_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_parties" ADD CONSTRAINT "case_parties_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_tasks" ADD CONSTRAINT "case_tasks_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_tasks" ADD CONSTRAINT "case_tasks_assigned_user_id_users_id_fk" FOREIGN KEY ("assigned_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cases" ADD CONSTRAINT "cases_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cases" ADD CONSTRAINT "cases_offer_id_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."offers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clearance_requests" ADD CONSTRAINT "clearance_requests_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lender_offers" ADD CONSTRAINT "lender_offers_application_id_bond_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."bond_applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lender_users" ADD CONSTRAINT "lender_users_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_buyer_id_users_id_fk" FOREIGN KEY ("buyer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_seller_id_users_id_fk" FOREIGN KEY ("seller_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_proposed_by_users_id_fk" FOREIGN KEY ("proposed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_task_id_case_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."case_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_canonical_unique" ON "users" USING btree (lower(trim("email")));--> statement-breakpoint
CREATE INDEX "bond_applications_case_created_idx" ON "bond_applications" USING btree ("case_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "case_archives_case_id_user_id_unique" ON "case_archives" USING btree ("case_id","user_id");--> statement-breakpoint
CREATE INDEX "case_archives_user_id_idx" ON "case_archives" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "case_archives_archived_at_idx" ON "case_archives" USING btree ("archived_at");--> statement-breakpoint
CREATE UNIQUE INDEX "case_parties_case_id_role_active_unique" ON "case_parties" USING btree ("case_id","role") WHERE "case_parties"."status" != 'removed';--> statement-breakpoint
CREATE INDEX "case_parties_case_status_role_idx" ON "case_parties" USING btree ("case_id","status","role");--> statement-breakpoint
CREATE INDEX "case_tasks_open_case_due_idx" ON "case_tasks" USING btree ("case_id","due_date") WHERE "case_tasks"."status" IN ('pending', 'in_progress');--> statement-breakpoint
CREATE INDEX "cases_admin_active_order_idx" ON "cases" USING btree ("status","health_status","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "lender_offers_application_lender_unique" ON "lender_offers" USING btree ("application_id","lender_code");--> statement-breakpoint
CREATE UNIQUE INDEX "lender_users_user_lender_unique" ON "lender_users" USING btree ("user_id","lender_code");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_task_assignment_unique" ON "notifications" USING btree ("user_id","case_id","task_id") WHERE "notifications"."type" = 'task_assigned' AND "notifications"."task_id" IS NOT NULL;