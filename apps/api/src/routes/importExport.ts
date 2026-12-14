import type { FastifyInstance } from 'fastify';
import { desc, eq, isNull, and } from 'drizzle-orm';
import { z } from 'zod';
import { missingRequired, validateFieldValue, type FieldType } from '@drippy/shared';
import { access, parse } from '../server.ts';
import { members, tasks, users } from '../db/schema.ts';
import { atEnd } from '../lib/position.ts';
import { badRequest, forbidden } from '../lib/errors.ts';
import { toCsv } from '../lib/csv.ts';
import { listMeta } from '../data/meta.ts';
import { record } from '../data/activity.ts';
import type { Scoped } from '../data/scoped.ts';
import { exportWorkspace } from '../data/admin.ts';
import { giveKeys } from '../data/taskkeys.ts';
import { IMPORT_FORMATS, parseImport, toDate, type ImportRow } from '../data/importers.ts';

const idParam = z.object({ id: z.uuid() });
const importSchema = z.object({
  format: z.enum(IMPORT_FORMATS),
  content: z.string().min(1).max(15 * 1024 * 1024),
  dryRun: z.boolean().optional(),
});
type Meta = Awaited<ReturnType<typeof listMeta>>;
type Field = Meta['fields'][number];

/** People in the workspace, by lower-cased email and name. */
async function memberDirectory(a: Awaited<ReturnType<typeof access>>) {
  const rows = await a.ws.raw
    .select({ id: users.id, name: users.name, email: users.email })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(a.ws.inWs(members));
  const byKey = new Map<string, string>();
  for (const r of rows) {
    byKey.set(r.email.toLowerCase(), r.id);
    if (!byKey.has(r.name.toLowerCase())) byKey.set(r.name.toLowerCase(), r.id);
  }
  return { rows, byKey };
}

const optionLabel = (f: Field, id: unknown) => (f.config.options ?? []).find((o) => o.id === id)?.label ?? String(id);

/** A custom value as a person would type it in a spreadsheet. */
function fieldText(f: Field, v: unknown, names: Map<string, string>): string {
  if (v === null || v === undefined) return '';
  switch (f.type as FieldType) {
    case 'dropdown':
      return optionLabel(f, v);
    case 'labels':
      return (v as string[]).map((x) => optionLabel(f, x)).join(', ');
    case 'person':
      return (v as string[]).map((x) => names.get(x) ?? x).join(', ');
    case 'checkbox':
      return v ? 'true' : 'false';
    default:
      return String(v);
  }
}

/** The reverse of fieldText; undefined when the cell can't be read for this field. */
function fieldValue(f: Field, raw: string, people: Map<string, string>): unknown {
  const s = raw.trim();
  if (!s) return undefined;
  const byLabel = (label: string) => (f.config.options ?? []).find((o) => o.label.toLowerCase() === label.trim().toLowerCase())?.id;
  let v: unknown;
  switch (f.type as FieldType) {
    case 'number':
      v = Number(s.replace(/,/g, ''));
      break;
    case 'checkbox':
      v = /^(true|yes|y|1|x|✓|checked)$/i.test(s);
      break;
    case 'date':
      v = toDate(s);
      break;
    case 'dropdown':
      v = byLabel(s);
      break;
    case 'labels':
      v = s.split(',').map(byLabel).filter(Boolean);
      break;
    case 'person':
      v = s.split(',').map((x) => people.get(x.trim().toLowerCase())).filter(Boolean);
      break;
    default:
      v = s;
  }
  try {
    const clean = validateFieldValue(f.type as FieldType, f.config, v);
    return clean === null ? undefined : clean;
  } catch {
    return undefined;
  }
}

/**
 * Works out what an import would create, without writing anything: the
 * status, assignees and parent of each row, and what could not be matched.
 */
function planImport(rows: ImportRow[], meta: Meta, people: Map<string, string>) {
  const statusByName = new Map(meta.statuses.map((s) => [s.name.toLowerCase(), s.id]));
  const firstOpen = meta.statuses.find((s) => s.category !== 'done') ?? meta.statuses[0]!;
  const firstDone = meta.statuses.find((s) => s.category === 'done') ?? firstOpen;
  const unmatchedStatuses = new Set<string>();
  const unmatchedPeople = new Set<string>();
  const keys = new Map(rows.map((r) => [r.key, r]));
  const byTitle = new Map(rows.map((r) => [r.title.toLowerCase(), r]));
  let subtasksSkipped = 0;

  const parentOf = (r: (typeof rows)[number]) => (r.parentKey ? (keys.get(r.parentKey) ?? byTitle.get(r.parentKey.toLowerCase())) : undefined);
  /** True when following parents up from `from` reaches `target` (or loops). */
  const leadsBackTo = (from: (typeof rows)[number], target: (typeof rows)[number]) => {
    const seen = new Set<unknown>();
    for (let cur: (typeof rows)[number] | undefined = from; cur; cur = parentOf(cur)) {
      if (cur === target || seen.has(cur)) return true;
      seen.add(cur);
    }
    return false;
  };
  const planned = rows.map((r) => {
    let statusId = r.status ? statusByName.get(r.status.toLowerCase()) : undefined;
    if (!statusId) {
      if (r.status) unmatchedStatuses.add(r.status);
      statusId = r.done ? firstDone.id : firstOpen.id;
    } else if (r.done && meta.statuses.find((s) => s.id === statusId)?.category !== 'done') statusId = firstDone.id;
    const assigneeIds = [
      ...new Set(
        r.assignees.flatMap((name) => {
          const id = people.get(name.toLowerCase());
          if (!id) unmatchedPeople.add(name);
          return id ? [id] : [];
        }),
      ),
    ];
    // Asana names the parent task; other formats give its id.
    let parent = r.parentKey ? parentOf(r) : undefined;
    if (parent && leadsBackTo(parent, r)) parent = undefined; // a parent loop in the file: keep the task top level
    if (parent && !meta.drips.subtasks) {
      subtasksSkipped++;
      parent = undefined;
    }
    const customValues: Record<string, unknown> = {};
    for (const f of meta.fields) {
      const cell = Object.entries(r.columns).find(([k]) => k.toLowerCase() === f.name.toLowerCase())?.[1];
      const v = cell === undefined ? undefined : fieldValue(f, cell, people);
      if (v !== undefined) customValues[f.id] = v;
    }
    return { row: r, statusId, assigneeIds, parentKey: parent?.key ?? null, customValues };
  });
  return {
    planned,
    summary: {
      tasks: planned.filter((p) => !p.parentKey).length,
      subtasks: planned.filter((p) => p.parentKey).length,
      unmatchedStatuses: [...unmatchedStatuses],
      unmatchedPeople: [...unmatchedPeople],
      // Subtasks are imported as ordinary tasks when the Subtasks Drip is off.
      subtasksFlattened: subtasksSkipped,
      fields: meta.fields.filter((f) => planned.some((p) => f.id in p.customValues)).map((f) => f.name),
    },
  };
}

export function importExportRoutes(app: FastifyInstance) {
  /** Every task in a List (home tasks and subtasks) as CSV. Import reads this format back. */
  app.get('/w/:ws/lists/:id/export.csv', async (req, reply) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const list = await a.loadList(id, 'read');
    const meta = await listMeta(a.ws, id);
    const rows = await a.ws.select(tasks, { where: eq(tasks.listId, id), orderBy: [tasks.position] });
    const people = await memberDirectory(a);
    const emails = new Map(people.rows.map((p) => [p.id, a.isGuest ? p.name : p.email]));
    const names = new Map(people.rows.map((p) => [p.id, p.name]));
    const status = new Map(meta.statuses.map((s) => [s.id, s.name]));
    // Parents first, each followed by its subtasks at every depth.
    const childrenOf = new Map<string | null, typeof rows>();
    for (const t of rows) childrenOf.set(t.parentTaskId, [...(childrenOf.get(t.parentTaskId) ?? []), t]);
    const ordered: typeof rows = [];
    const seen = new Set<string>();
    const walk = (t: (typeof rows)[number]) => {
      if (seen.has(t.id)) return;
      seen.add(t.id);
      ordered.push(t);
      for (const c of childrenOf.get(t.id) ?? []) walk(c);
    };
    for (const t of rows) if (!t.parentTaskId || !rows.some((p) => p.id === t.parentTaskId)) walk(t);
    const header = ['ID', 'Parent ID', 'Title', 'Description', 'Status', 'Priority', 'Due Date', 'Assignees', 'Assignee Emails', 'Created At', ...meta.fields.map((f) => f.name)];
    const body = ordered.map((t) => [
      t.id,
      t.parentTaskId ?? '',
      t.title,
      t.description,
      status.get(t.statusId) ?? '',
      t.priority ?? '',
      t.dueDate ?? '',
      t.assigneeIds.map((u) => names.get(u) ?? '').filter(Boolean).join(', '),
      t.assigneeIds.map((u) => emails.get(u) ?? '').filter(Boolean).join(', '),
      t.createdAt.toISOString(),
      ...meta.fields.map((f) => fieldText(f, t.customValues[f.id], names)),
    ]);
    const filename = `${list.name.replace(/[^\w .-]+/g, '').trim() || 'list'}.csv`;
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="${filename}"`)
      .send('﻿' + toCsv([header, ...body]));
  });

  /**
   * Creates tasks in a List from a Drippy, Asana or ClickUp CSV, or a Trello
   * JSON export. With dryRun it only reports what it would do.
   */
  app.post('/w/:ws/lists/:id/import', { bodyLimit: 16 * 1024 * 1024 }, async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const body = parse(importSchema, req.body);
    if (a.isGuest) throw forbidden();
    await a.loadList(id, 'read');
    a.require('tasks.create');
    const meta = await listMeta(a.ws, id);
    if (!meta.statuses.length) throw badRequest('This List has no statuses');
    const rows = parseImport(body.format, body.content);
    const people = await memberDirectory(a);
    const { planned, summary } = planImport(rows, meta, people.byKey);
    if (meta.drips.custom_fields) {
      const invalid = planned.find((p) => missingRequired(meta.fields, p.customValues).length);
      if (invalid) throw badRequest(`Imported task "${invalid.row.title}" is missing required fields`);
    }
    if (body.dryRun) return { dryRun: true, summary, sample: planned.slice(0, 5).map((p) => ({ title: p.row.title, statusId: p.statusId, dueDate: p.row.dueDate, subtask: !!p.parentKey })) };

    const created = await a.ws.tx(async (ws) => {
      const [last] = await ws.select(tasks, {
        where: and(eq(tasks.listId, id), isNull(tasks.parentTaskId)),
        orderBy: [desc(tasks.position)],
        limit: 1,
      });
      let pos = last?.position ?? null;
      const subPos = new Map<string, string | null>();
      const idByKey = new Map<string, string>();
      const values = (p: (typeof planned)[number], parentTaskId: string | null, position: string) => ({
        listId: id,
        parentTaskId,
        title: p.row.title,
        description: p.row.description,
        statusId: p.statusId,
        priority: p.row.priority,
        dueDate: p.row.dueDate,
        assigneeIds: p.assigneeIds,
        customValues: p.customValues,
        position,
        createdBy: a.userId,
      });
      // Parents first so subtasks can point at them.
      const parents = planned.filter((p) => !p.parentKey);
      const parentRows = await insertChunks(ws, parents.map((p) => values(p, null, (pos = atEnd(pos)))));
      parents.forEach((p, i) => idByKey.set(p.row.key, parentRows[i]!.id));
      // Then subtasks, one depth at a time, each level under rows already made.
      const subs = planned.filter((p) => p.parentKey);
      const subRows: { id: string }[] = [];
      let waiting = subs;
      while (waiting.length) {
        const ready = waiting.filter((p) => idByKey.has(p.parentKey!));
        // A parent the plan dropped (subtasks off): the rest go in at the top level.
        const level = ready.length ? ready : waiting;
        const rowsAdded = await insertChunks(
          ws,
          level.map((p) => {
            const parentId = idByKey.get(p.parentKey!) ?? null;
            if (!parentId) return values(p, null, (pos = atEnd(pos)));
            const position = atEnd(subPos.get(parentId) ?? null);
            subPos.set(parentId, position);
            return values(p, parentId, position);
          }),
        );
        level.forEach((p, i) => idByKey.set(p.row.key, rowsAdded[i]!.id));
        subRows.push(...rowsAdded);
        waiting = waiting.filter((p) => !level.includes(p));
      }
      await giveKeys(ws, meta.list.spaceId, [...parentRows, ...subRows].map((t) => t.id));
      return parentRows.length + subs.length;
    });
    await record(a, { objectType: 'list', objectId: id, action: 'imported', change: { format: body.format, tasks: created } }, 'task');
    return { created, summary };
  });

  /**
   * The whole workspace as JSON, for owners: the same format the
   * `admin workspace:export` command writes, without passwords, tokens or
   * webhook secrets. Hosting operators move workspaces with the command.
   */
  app.get('/w/:ws/export', async (req, reply) => {
    const a = await access(req);
    a.require('workspace.manage');
    const data = await exportWorkspace(a.workspaceId);
    delete data.tables.api_tokens;
    delete data.tables.webhook_deliveries;
    delete data.tables.invites;
    data.tables.webhooks = (data.tables.webhooks ?? []).map((w) => ({ ...(w as object), secret: null }));
    const slug = String((data.workspace as { slug?: string }).slug ?? 'workspace').replace(/[^\w-]+/g, '');
    return reply.header('content-disposition', `attachment; filename="${slug}-export.json"`).send(data);
  });
}

type NewTask = Omit<typeof tasks.$inferInsert, 'workspaceId'>;

/** Inserts in batches so a large import stays under Postgres's parameter limit. */
async function insertChunks(ws: Scoped, rows: NewTask[]) {
  const out: (typeof tasks.$inferSelect)[] = [];
  for (let i = 0; i < rows.length; i += 500) out.push(...(await ws.insertMany(tasks, rows.slice(i, i + 500))));
  return out;
}
