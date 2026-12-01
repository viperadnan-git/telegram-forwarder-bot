CREATE TYPE "public"."chat_issue" AS ENUM('removed', 'blocked', 'no_rights', 'not_admin', 'gone', 'deactivated', 'is_bot', 'never_messaged');--> statement-breakpoint
ALTER TABLE "routes" ADD COLUMN "source_issue" "chat_issue";--> statement-breakpoint
ALTER TABLE "routes" ADD COLUMN "dest_issue" "chat_issue";--> statement-breakpoint
CREATE INDEX "routes_source_chat_id_idx" ON "routes" USING btree ("source_chat_id");--> statement-breakpoint
CREATE INDEX "routes_dest_chat_id_idx" ON "routes" USING btree ("dest_chat_id");--> statement-breakpoint
ALTER TABLE "routes" ADD CONSTRAINT "routes_issue_only_when_stopped_check" CHECK ("routes"."status" NOT IN ('active', 'paused') OR ("routes"."source_issue" IS NULL AND "routes"."dest_issue" IS NULL));