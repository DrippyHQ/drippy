CREATE TABLE "task_followers" (
	"workspace_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"following" boolean DEFAULT true NOT NULL,
	CONSTRAINT "task_followers_task_id_user_id_pk" PRIMARY KEY("task_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "task_followers" ADD CONSTRAINT "task_followers_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_followers" ADD CONSTRAINT "task_followers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_followers" ADD CONSTRAINT "task_followers_task_fk" FOREIGN KEY ("workspace_id","task_id") REFERENCES "public"."tasks"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_followers_user_idx" ON "task_followers" USING btree ("workspace_id","user_id");--> statement-breakpoint
-- Existing tasks: their creators and assignees follow them.
INSERT INTO "task_followers" ("workspace_id", "task_id", "user_id")
SELECT t."workspace_id", t."id", u."id"
FROM "tasks" t
CROSS JOIN LATERAL (
  SELECT t."created_by" AS id WHERE t."created_by" IS NOT NULL
  UNION
  SELECT unnest(t."assignee_ids")
) u
WHERE EXISTS (SELECT 1 FROM "users" WHERE "users"."id" = u."id")
ON CONFLICT DO NOTHING;
