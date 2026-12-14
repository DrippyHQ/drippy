CREATE TABLE "task_keys" (
	"workspace_id" uuid NOT NULL,
	"key" text NOT NULL,
	"task_id" uuid NOT NULL,
	CONSTRAINT "task_keys_workspace_id_key_pk" PRIMARY KEY("workspace_id","key")
);
--> statement-breakpoint
ALTER TABLE "spaces" ADD COLUMN "task_prefix" text;--> statement-breakpoint
ALTER TABLE "spaces" ADD COLUMN "next_task_number" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "task_key" text;--> statement-breakpoint
ALTER TABLE "task_keys" ADD CONSTRAINT "task_keys_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_keys" ADD CONSTRAINT "task_keys_task_fk" FOREIGN KEY ("workspace_id","task_id") REFERENCES "public"."tasks"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_keys_task_idx" ON "task_keys" USING btree ("workspace_id","task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "spaces_ws_prefix_uq" ON "spaces" USING btree ("workspace_id","task_prefix");