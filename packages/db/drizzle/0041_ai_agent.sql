CREATE TABLE "ai_agent_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"inbound_message_id" uuid NOT NULL,
	"reply_message_id" uuid,
	"outcome" text NOT NULL,
	"reason" text,
	"model" text NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"cached_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_agent_runs_inbound_message_unique" UNIQUE("organization_id","inbound_message_id"),
	CONSTRAINT "ai_agent_runs_outcome_valid" CHECK ("ai_agent_runs"."outcome" in ('replied', 'handoff')),
	CONSTRAINT "ai_agent_runs_reason_valid" CHECK (("ai_agent_runs"."outcome" = 'handoff') = ("ai_agent_runs"."reason" is not null) and ("ai_agent_runs"."reason" is null or "ai_agent_runs"."reason" in ('customer_request', 'not_in_knowledge', 'needs_action', 'complaint', 'keyword', 'max_replies', 'daily_limit', 'unsupported_message', 'refused', 'agent_unavailable', 'failed')))
);
--> statement-breakpoint
CREATE TABLE "ai_agents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"model" text NOT NULL,
	"speed" text NOT NULL,
	"tone" text NOT NULL,
	"reply_length" text NOT NULL,
	"skill" text DEFAULT '' NOT NULL,
	"documents" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"handoff_keywords" text[] DEFAULT '{}'::text[] NOT NULL,
	"handoff_message" text,
	"max_replies" integer DEFAULT 20 NOT NULL,
	"updated_by_user_id" uuid,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_agents_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "ai_agents_name_length" CHECK (char_length("ai_agents"."name") between 1 and 50),
	CONSTRAINT "ai_agents_model_valid" CHECK ("ai_agents"."model" in ('claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5')),
	CONSTRAINT "ai_agents_speed_valid" CHECK ("ai_agents"."speed" in ('fast', 'balanced', 'thorough')),
	CONSTRAINT "ai_agents_tone_valid" CHECK ("ai_agents"."tone" in ('professional', 'friendly', 'casual')),
	CONSTRAINT "ai_agents_reply_length_valid" CHECK ("ai_agents"."reply_length" in ('short', 'medium', 'detailed')),
	CONSTRAINT "ai_agents_max_replies_range" CHECK ("ai_agents"."max_replies" between 1 and 50)
);
--> statement-breakpoint
CREATE TABLE "ai_settings" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"api_key_encrypted" text NOT NULL,
	"api_key_tail" text NOT NULL,
	"daily_reply_limit" integer DEFAULT 500 NOT NULL,
	"last_test_code" text,
	"last_tested_at" timestamp with time zone,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_settings_daily_reply_limit_range" CHECK ("ai_settings"."daily_reply_limit" between 1 and 50000),
	CONSTRAINT "ai_settings_last_test_code_valid" CHECK ("ai_settings"."last_test_code" is null or "ai_settings"."last_test_code" in ('ok', 'invalid_key', 'no_permission', 'no_credit', 'rate_limited', 'model_unavailable', 'unreachable', 'unknown'))
);
--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN "ai_agent_id" uuid;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "ai_agent_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_agent_runs" ADD CONSTRAINT "ai_agent_runs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_agent_runs" ADD CONSTRAINT "ai_agent_runs_organization_id_agent_id_fk" FOREIGN KEY ("organization_id","agent_id") REFERENCES "public"."ai_agents"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_agents" ADD CONSTRAINT "ai_agents_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_agents" ADD CONSTRAINT "ai_agents_organization_id_updated_by_user_id_fk" FOREIGN KEY ("organization_id","updated_by_user_id") REFERENCES "public"."users"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_settings" ADD CONSTRAINT "ai_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_settings" ADD CONSTRAINT "ai_settings_organization_id_updated_by_user_id_fk" FOREIGN KEY ("organization_id","updated_by_user_id") REFERENCES "public"."users"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_agent_runs_organization_id_created_at_idx" ON "ai_agent_runs" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_agent_runs_conversation_id_idx" ON "ai_agent_runs" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "ai_agent_runs_agent_id_created_at_idx" ON "ai_agent_runs" USING btree ("agent_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_agents_organization_id_name_live_unique" ON "ai_agents" USING btree ("organization_id",lower("name")) WHERE "ai_agents"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "channels" ADD CONSTRAINT "channels_organization_id_ai_agent_id_fk" FOREIGN KEY ("organization_id","ai_agent_id") REFERENCES "public"."ai_agents"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_organization_id_ai_agent_id_fk" FOREIGN KEY ("organization_id","ai_agent_id") REFERENCES "public"."ai_agents"("organization_id","id") ON DELETE restrict ON UPDATE no action;