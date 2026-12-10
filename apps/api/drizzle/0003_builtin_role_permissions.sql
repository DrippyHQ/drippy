-- Built-in roles now take their permissions from code (packages/shared/src/permissions.ts),
-- and the core no longer has role editing. Bring the stored rows in line, so what the database
-- says matches what the app does. Rows that are not built in are left alone.
UPDATE "roles" SET "permissions" = '["workspace.manage","members.manage","structure.manage","settings.manage","views.manage","tasks.create","tasks.edit","tasks.delete","comments.create"]'::jsonb WHERE "system_key" = 'owner';--> statement-breakpoint
UPDATE "roles" SET "permissions" = '["members.manage","structure.manage","settings.manage","views.manage","tasks.create","tasks.edit","tasks.delete","comments.create"]'::jsonb WHERE "system_key" = 'admin';--> statement-breakpoint
UPDATE "roles" SET "permissions" = '["views.manage","tasks.create","tasks.edit","tasks.delete","comments.create"]'::jsonb WHERE "system_key" = 'member';--> statement-breakpoint
UPDATE "roles" SET "permissions" = '["comments.create"]'::jsonb WHERE "system_key" = 'guest';
