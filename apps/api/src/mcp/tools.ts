/**
 * The Drippy tools an AI assistant sees over MCP.
 *
 * Every tool calls the ordinary Drippy REST API in-process (Fastify inject)
 * with the caller's own API token, so roles, guest shares, read-only
 * workspaces, notifications, webhooks and the activity log all behave exactly
 * as they do in the app. Nothing here reads or writes the database directly.
 */
import type { FastifyInstance } from 'fastify';
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { config } from '../config.ts';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A problem the assistant should read and can recover from. */
export class ToolError extends Error {}

export interface Caller {
  workspaceId: string;
  /** Called with the REST path below /api/w/:ws, e.g. '/tree'. */
  api(method: Method, path: string, body?: unknown): Promise<Json>;
}

/** The REST API, as the token's owner. */
export function restCaller(app: FastifyInstance, token: string, workspaceId: string): Caller {
  return {
    workspaceId,
    async api(method, path, body) {
      const res = await app.inject({
        method,
        url: `/api/w/${workspaceId}${path}`,
        headers: { authorization: `Bearer ${token}` },
        ...(body !== undefined ? { payload: body as object } : {}),
      });
      const data = res.body ? JSON.parse(res.body) : {};
      if (res.statusCode >= 400) throw new ToolError(data.error ?? `Drippy answered ${res.statusCode}`);
      return data;
    },
  };
}

const id = z.uuid();
const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 1) }] });
const taskUrl = (ws: string, t: { id: string; listId: string }) => `${config.appUrl}/w/${ws}/l/${t.listId}?task=${t.id}`;

/** Status names and people's names, so the assistant can talk like a person. */
async function lookups(c: Caller, listId?: string) {
  const [{ members }, meta] = await Promise.all([c.api('GET', '/members'), listId ? c.api('GET', `/lists/${listId}/meta`) : null]);
  const people = new Map<string, string>(members.map((m: Json) => [m.userId, m.name]));
  const statuses: { id: string; name: string; category: string }[] = meta?.statuses ?? [];
  return {
    statuses,
    person: (userId: string | null) => (userId ? (people.get(userId) ?? 'Former member') : null),
    status: (statusId: string) => statuses.find((s) => s.id === statusId)?.name ?? statusId,
    /** A status by name (any case) or id. */
    statusId(nameOrId: string) {
      const s = statuses.find((x) => x.id === nameOrId || x.name.toLowerCase() === nameOrId.trim().toLowerCase());
      if (!s) throw new ToolError(`No status "${nameOrId}" in this List. Its statuses: ${statuses.map((x) => x.name).join(', ')}`);
      return s.id;
    },
  };
}

function brief(c: Caller, t: Json, l: Awaited<ReturnType<typeof lookups>>) {
  return {
    id: t.id,
    title: t.title,
    status: l.status(t.statusId),
    priority: t.priority,
    dueDate: t.dueDate,
    assignees: t.assigneeIds.map((u: string) => ({ id: u, name: l.person(u) })),
    listId: t.listId,
    ...(t.parentTaskId ? { parentTaskId: t.parentTaskId } : {}),
    url: taskUrl(c.workspaceId, t),
  };
}

/** Builds the MCP server for one request. */
export function buildMcpServer(c: Caller) {
  const server = new McpServer(
    { name: 'drippy', version: '1.0.0' },
    {
      instructions:
        'Drippy is a work-management app: a workspace has Spaces, which hold Folders and Lists; Lists hold tasks. ' +
        'Use search or list_spaces to find things, then work with ids. You act as the signed-in person and can only see and change what they can.',
    },
  );

  type Shape = z.ZodObject<z.ZodRawShape>;
  function tool<S extends Shape>(
    name: string,
    description: string,
    inputSchema: S,
    annotations: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean },
    run: (args: z.output<S>) => Promise<unknown>,
  ) {
    server.registerTool(name, { description, inputSchema, annotations: { openWorldHint: false, ...annotations } }, (async (args: z.output<S>) => {
      try {
        return text(await run(args));
      } catch (err) {
        if (err instanceof ToolError) return { ...text(err.message), isError: true };
        throw err;
      }
    }) as never);
  }

  const read = { readOnlyHint: true };
  const write = { readOnlyHint: false, destructiveHint: false };

  // ------------------------------------------------------------ finding things

  tool('get_workspace', 'The workspace, who you are in it (role, guest or member) and what you may do.', z.object({}), read, async () => {
    const { workspace, me } = await c.api('GET', '');
    return { workspace: { id: workspace.id, name: workspace.name, url: `${config.appUrl}/w/${workspace.id}` }, you: me };
  });

  tool('list_members', 'People in the workspace, with the user ids to use for assignees.', z.object({}), read, async () => {
    const { members } = await c.api('GET', '/members');
    return members.map((m: Json) => ({ userId: m.userId, name: m.name, email: m.email, role: m.roleName, guest: m.kind === 'guest' }));
  });

  tool(
    'search',
    'Finds tasks (by title or description) and Lists (by name). Up to 30 tasks and 10 Lists.',
    z.object({ query: z.string().trim().min(1).max(200).describe('Words to look for') }),
    read,
    async ({ query }) => {
      const r = await c.api('GET', `/search?q=${encodeURIComponent(query)}`);
      return {
        tasks: r.tasks.map((t: Json) => ({ id: t.id, title: t.title, status: t.statusName, listId: t.listId, listName: t.listName, url: taskUrl(c.workspaceId, t) })),
        lists: r.lists,
      };
    },
  );

  tool('list_spaces', 'Every Space with its Folders and Lists that you can see, as a tree.', z.object({}), read, async () => {
    const { spaces, folders, lists } = await c.api('GET', '/tree');
    const live = (x: Json) => !x.archived;
    const listsIn = (spaceId: string, folderId: string | null) =>
      lists.filter((l: Json) => live(l) && l.spaceId === spaceId && l.folderId === folderId).map((l: Json) => ({ id: l.id, name: l.name }));
    const foldersIn = (spaceId: string, parentId: string | null): Json[] =>
      folders
        .filter((f: Json) => live(f) && f.spaceId === spaceId && (f.parentFolderId ?? null) === parentId)
        .map((f: Json) => ({ id: f.id, name: f.name, folders: foldersIn(spaceId, f.id), lists: listsIn(spaceId, f.id) }));
    return spaces.filter(live).map((s: Json) => ({ id: s.id, name: s.name, folders: foldersIn(s.id, null), lists: listsIn(s.id, null) }));
  });

  tool(
    'list_tasks',
    "Tasks in a List, with the List's statuses. Finished tasks are left out unless include_done is true.",
    z.object({
      list_id: id,
      include_done: z.boolean().optional(),
      assignee: z.string().optional().describe('Only tasks assigned to this user id, or "me"'),
    }),
    read,
    async ({ list_id, include_done, assignee }) => {
      const [{ tasks }, l, who] = await Promise.all([
        c.api('GET', `/lists/${list_id}/tasks`),
        lookups(c, list_id),
        assignee === 'me' ? c.api('GET', '') : null,
      ]);
      const done = new Set(l.statuses.filter((s) => s.category === 'done').map((s) => s.id));
      const userId = assignee === 'me' ? await myUserId(c, who.me.memberId) : assignee;
      const rows = tasks.filter((t: Json) => (include_done || !done.has(t.statusId)) && (!userId || t.assigneeIds.includes(userId)));
      return {
        statuses: l.statuses.map((s) => ({ name: s.name, category: s.category })),
        tasks: rows.map((t: Json) => brief(c, t, l)),
      };
    },
  );

  tool(
    'get_task',
    'One task with its description, subtasks, comments, dependencies and the statuses it can move to.',
    z.object({ task_id: id }),
    read,
    async ({ task_id }) => {
      const r = await c.api('GET', `/tasks/${task_id}`);
      const l = await lookups(c, r.task.listId);
      return {
        ...brief(c, r.task, l),
        description: r.task.description,
        customValues: r.task.customValues,
        recurrence: r.task.recurrence,
        createdAt: r.task.createdAt,
        updatedAt: r.task.updatedAt,
        availableStatuses: l.statuses.map((s) => s.name),
        subtasks: r.subtasks.map((t: Json) => brief(c, t, l)),
        comments: r.comments.map((m: Json) => ({ id: m.id, author: l.person(m.authorId), body: m.body, at: m.createdAt })),
        blockedBy: r.blockedBy,
        blocking: r.blocking,
        attachments: r.attachments.map((f: Json) => ({ id: f.id, name: f.name })),
      };
    },
  );

  // ------------------------------------------------------------ changing tasks

  const fields = {
    description: z.string().max(50_000).optional().describe('Markdown'),
    status: z.string().optional().describe('Status name, e.g. "In progress"'),
    priority: z.enum(['urgent', 'high', 'normal', 'low']).nullable().optional(),
    due_date: z.iso.date().nullable().optional().describe('YYYY-MM-DD, or null to clear'),
  };

  tool(
    'create_task',
    'Creates a task (or a subtask, with parent_task_id) in a List.',
    z.object({
      list_id: id,
      title: z.string().trim().min(1).max(500),
      ...fields,
      assignee_ids: z.array(id).max(50).optional(),
      parent_task_id: id.optional(),
    }),
    write,
    async (a) => {
      const l = await lookups(c, a.list_id);
      const { task } = await c.api('POST', '/tasks', {
        listId: a.list_id,
        title: a.title,
        description: a.description,
        statusId: a.status ? l.statusId(a.status) : undefined,
        priority: a.priority,
        dueDate: a.due_date,
        assigneeIds: a.assignee_ids,
        parentTaskId: a.parent_task_id,
      });
      return brief(c, task, l);
    },
  );

  tool(
    'update_task',
    'Changes a task: title, description, status, priority, due date, or moves it to another List. Leave out what should stay the same.',
    z.object({ task_id: id, title: z.string().trim().min(1).max(500).optional(), ...fields, list_id: id.optional().describe('Move to this List') }),
    { ...write, idempotentHint: true },
    async (a) => {
      const { task: current } = await c.api('GET', `/tasks/${a.task_id}`);
      const l = await lookups(c, a.list_id ?? current.listId);
      const { task } = await c.api('PATCH', `/tasks/${a.task_id}`, {
        title: a.title,
        description: a.description,
        statusId: a.status ? l.statusId(a.status) : undefined,
        priority: a.priority,
        dueDate: a.due_date,
        listId: a.list_id,
      });
      return brief(c, task, l);
    },
  );

  tool(
    'assign_task',
    'Adds or removes assignees on a task. Use list_members for user ids; "me" means you.',
    z.object({ task_id: id, add: z.array(z.string()).max(50).optional(), remove: z.array(z.string()).max(50).optional() }),
    { ...write, idempotentHint: true },
    async ({ task_id, add = [], remove = [] }) => {
      const [{ task }, { me }] = await Promise.all([c.api('GET', `/tasks/${task_id}`), c.api('GET', '')]);
      const self = add.includes('me') || remove.includes('me') ? await myUserId(c, me.memberId) : '';
      const resolve = (xs: string[]) => xs.map((x) => (x === 'me' ? self : x));
      const next = new Set<string>(task.assigneeIds);
      for (const u of resolve(add)) next.add(u);
      for (const u of resolve(remove)) next.delete(u);
      const { task: updated } = await c.api('PATCH', `/tasks/${task_id}`, { assigneeIds: [...next] });
      return brief(c, updated, await lookups(c, updated.listId));
    },
  );

  tool(
    'add_comment',
    'Comments on a task. Mention someone with @[Name](<userId>) so they are notified.',
    z.object({ task_id: id, body: z.string().trim().min(1).max(20_000).describe('Markdown') }),
    write,
    async ({ task_id, body }) => {
      const { comment } = await c.api('POST', `/tasks/${task_id}/comments`, { body });
      return { id: comment.id, taskId: task_id, body: comment.body, at: comment.createdAt };
    },
  );

  // ------------------------------------------------------------ time

  tool('list_time_entries', 'Time logged on a task, newest first, with the total.', z.object({ task_id: id }), read, async ({ task_id }) => {
    const [r, l] = await Promise.all([c.api('GET', `/tasks/${task_id}/time`), lookups(c)]);
    return {
      totalMinutes: Math.round(r.totalSeconds / 60),
      entries: r.entries.map((e: Json) => ({ id: e.id, person: l.person(e.userId), date: e.spentOn, minutes: e.seconds === null ? null : Math.round(e.seconds / 60), running: e.running, note: e.note })),
    };
  });

  tool(
    'log_time',
    'Logs time you spent on a task.',
    z.object({
      task_id: id,
      minutes: z.number().int().min(1).max(24 * 60),
      date: z.iso.date().optional().describe('YYYY-MM-DD; today when left out'),
      note: z.string().trim().max(500).optional(),
    }),
    write,
    async ({ task_id, minutes, date, note }) => {
      const r = await c.api('POST', `/tasks/${task_id}/time`, { minutes, spentOn: date, note });
      return { logged: `${minutes} min`, taskTotalMinutes: Math.round(r.totalSeconds / 60) };
    },
  );

  tool('start_timer', 'Starts your timer on a task. A timer already running on another task stops and its time is saved.', z.object({ task_id: id }), write, async ({ task_id }) => {
    const { timer } = await c.api('POST', `/tasks/${task_id}/timer`);
    return { running: true, task: timer.task, startedAt: timer.startedAt };
  });

  tool('stop_timer', 'Stops your running timer and saves the time on its task.', z.object({}), write, async () => {
    const { stopped } = await c.api('DELETE', '/timer');
    return stopped ? { stopped: true, taskId: stopped.taskId, minutes: Math.round(stopped.seconds / 60) } : { stopped: false, note: 'No timer was running' };
  });

  return server;
}

/** The caller's user id, from their member id. */
async function myUserId(c: Caller, memberId: string): Promise<string> {
  const { members } = await c.api('GET', '/members');
  const me = members.find((m: Json) => m.id === memberId);
  if (!me) throw new ToolError('Could not find you in this workspace');
  return me.userId;
}
