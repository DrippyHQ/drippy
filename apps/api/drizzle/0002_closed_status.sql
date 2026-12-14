-- Every status set (a Space's, or a List's own) gets one "Closed" status, placed last.
-- Appending a character to the last fractional key sorts just after it.
INSERT INTO "statuses" ("workspace_id", "scope_type", "scope_id", "name", "color", "category", "position")
SELECT s."workspace_id", s."scope_type", s."scope_id",
       CASE WHEN bool_or(lower(s."name") = 'closed') THEN 'Closed (hidden)' ELSE 'Closed' END,
       '#5f6b7a', 'closed', max(s."position") || 'V'
FROM "statuses" s
WHERE NOT s."archived"
GROUP BY s."workspace_id", s."scope_type", s."scope_id"
HAVING NOT bool_or(s."category" = 'closed');
