CREATE TABLE "claude_app_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"waiting" integer DEFAULT 0 NOT NULL,
	"code" text,
	"session_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "claude_app_runs_kind_valid" CHECK ("claude_app_runs"."kind" in ('auto', 'test')),
	CONSTRAINT "claude_app_runs_code_valid" CHECK ("claude_app_runs"."code" is null or "claude_app_runs"."code" in ('ok', 'invalid_token', 'no_permission', 'not_found', 'paused', 'rate_limited', 'unreachable', 'unknown'))
);
--> statement-breakpoint
CREATE TABLE "claude_apps" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"api_key_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"hide_phone" boolean DEFAULT true NOT NULL,
	"trigger_enabled" boolean DEFAULT false NOT NULL,
	"trigger_routine_id" text,
	"trigger_token_encrypted" text,
	"trigger_token_tail" text,
	"trigger_code" text,
	"trigger_blocked_until" timestamp with time zone,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "claude_apps_mode_valid" CHECK ("claude_apps"."mode" in ('read', 'suggest', 'reply')),
	CONSTRAINT "claude_apps_trigger_ready" CHECK (not "claude_apps"."trigger_enabled" or ("claude_apps"."mode" = 'reply' and "claude_apps"."trigger_routine_id" is not null and "claude_apps"."trigger_token_encrypted" is not null)),
	CONSTRAINT "claude_apps_trigger_routine_id_format" CHECK ("claude_apps"."trigger_routine_id" is null or "claude_apps"."trigger_routine_id" ~ '^trig_[A-Za-z0-9]{8,64}$'),
	CONSTRAINT "claude_apps_trigger_code_valid" CHECK ("claude_apps"."trigger_code" is null or "claude_apps"."trigger_code" in ('ok', 'invalid_token', 'no_permission', 'not_found', 'paused', 'rate_limited', 'unreachable', 'unknown'))
);
--> statement-breakpoint
ALTER TABLE "ai_agent_runs" DROP CONSTRAINT "ai_agent_runs_reason_valid";--> statement-breakpoint
ALTER TABLE "ai_agents" DROP CONSTRAINT "ai_agents_max_replies_range";--> statement-breakpoint
ALTER TABLE "ai_settings" DROP CONSTRAINT "ai_settings_daily_reply_limit_range";--> statement-breakpoint
ALTER TABLE "ai_agents" ALTER COLUMN "max_replies" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "ai_agents" ALTER COLUMN "max_replies" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_settings" ALTER COLUMN "daily_reply_limit" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "ai_settings" ALTER COLUMN "daily_reply_limit" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN "claude_app_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "claude_app_runs" ADD CONSTRAINT "claude_app_runs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claude_apps" ADD CONSTRAINT "claude_apps_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claude_apps" ADD CONSTRAINT "claude_apps_organization_id_api_key_id_fk" FOREIGN KEY ("organization_id","api_key_id") REFERENCES "public"."api_keys"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claude_apps" ADD CONSTRAINT "claude_apps_organization_id_updated_by_user_id_fk" FOREIGN KEY ("organization_id","updated_by_user_id") REFERENCES "public"."users"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "claude_app_runs_organization_id_created_at_idx" ON "claude_app_runs" USING btree ("organization_id","created_at");--> statement-breakpoint
ALTER TABLE "ai_agent_runs" ADD CONSTRAINT "ai_agent_runs_reason_valid" CHECK (("ai_agent_runs"."outcome" = 'handoff') = ("ai_agent_runs"."reason" is not null) and ("ai_agent_runs"."reason" is null or "ai_agent_runs"."reason" in ('customer_request', 'not_in_knowledge', 'needs_action', 'complaint', 'keyword', 'max_replies', 'daily_limit', 'loop', 'unsupported_message', 'refused', 'agent_unavailable', 'failed')));--> statement-breakpoint
ALTER TABLE "ai_agents" ADD CONSTRAINT "ai_agents_max_replies_range" CHECK ("ai_agents"."max_replies" between 1 and 500);--> statement-breakpoint
ALTER TABLE "ai_settings" ADD CONSTRAINT "ai_settings_daily_reply_limit_range" CHECK ("ai_settings"."daily_reply_limit" between 1 and 1000000);--> statement-breakpoint
ALTER TABLE "channels" ADD CONSTRAINT "channels_single_claude" CHECK (not ("channels"."claude_app_enabled" and "channels"."ai_agent_id" is not null));