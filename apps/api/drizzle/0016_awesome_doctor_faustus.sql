CREATE TABLE "task_keys" (
	"workspace_id" uuid NOT NULL,
	"key" text NOT NULL,
	"task_id" uuid NOT NULL,
	CONSTRAINT "task_keys_workspace_id_key_pk" PRIMARY KEY("workspace_id","key")
);
--> statement-breakpoint
ALTER TABLE "field_defs" ADD COLUMN "required" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "spaces" ADD COLUMN "task_prefix" text;--> statement-breakpoint
ALTER TABLE "spaces" ADD COLUMN "next_task_number" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "time_estimate" integer;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "task_key" text;--> statement-breakpoint
ALTER TABLE "task_keys" ADD CONSTRAINT "task_keys_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_keys" ADD CONSTRAINT "task_keys_task_fk" FOREIGN KEY ("workspace_id","task_id") REFERENCES "public"."tasks"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_keys_task_idx" ON "task_keys" USING btree ("workspace_id","task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "spaces_ws_prefix_uq" ON "spaces" USING btree ("workspace_id","task_prefix");
--> statement-breakpoint
-- Existing workspaces need a Closed status too, since status sets now require one.
WITH scopes AS (
	SELECT s."workspace_id", 'space'::text AS "scope_type", s."id" AS "scope_id"
	FROM "spaces" s
	UNION ALL
	SELECT l."workspace_id", 'list'::text AS "scope_type", l."id" AS "scope_id"
	FROM "lists" l
	WHERE EXISTS (
		SELECT 1 FROM "statuses" own
		WHERE own."workspace_id" = l."workspace_id" AND own."scope_type" = 'list' AND own."scope_id" = l."id" AND NOT own."archived"
	)
), missing AS (
	SELECT x.*, COALESCE((
		SELECT st."position" || 'V' FROM "statuses" st
		WHERE st."workspace_id" = x."workspace_id" AND st."scope_type" = x."scope_type" AND st."scope_id" = x."scope_id"
		ORDER BY st."position" DESC LIMIT 1
	), 'a0') AS "position"
	FROM scopes x
	WHERE NOT EXISTS (
		SELECT 1 FROM "statuses" st
		WHERE st."workspace_id" = x."workspace_id" AND st."scope_type" = x."scope_type" AND st."scope_id" = x."scope_id" AND st."category" = 'closed' AND NOT st."archived"
	)
)
INSERT INTO "statuses" ("workspace_id", "scope_type", "scope_id", "name", "color", "category", "position")
SELECT m."workspace_id", m."scope_type", m."scope_id",
	-- A set that already has a (non-Closed) status called "Closed" gets "Closed (hidden)", so names stay distinct.
	CASE WHEN EXISTS (
		SELECT 1 FROM "statuses" st
		WHERE st."workspace_id" = m."workspace_id" AND st."scope_type" = m."scope_type" AND st."scope_id" = m."scope_id" AND lower(st."name") = 'closed' AND NOT st."archived"
	) THEN 'Closed (hidden)' ELSE 'Closed' END,
	'#5f6b7a', 'closed', m."position" FROM missing m;
