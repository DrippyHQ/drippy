import { useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import type { ViewConfig } from '@drippy/shared';
import { patch, post, del, type View } from '../lib/api.ts';
import { useCan, useListMeta, useSession, useMembers, useTasks, useTree, useViews, useWsId, useWsMutation } from '../lib/queries.ts';
import { ME, groupVisibleTasks, closedCount, groupOptions, sortOptions, visibleTasks } from '../lib/viewlogic.ts';
import { ListView } from '../components/ListView.tsx';
import { BoardView } from '../components/BoardView.tsx';
import { CalendarView } from '../components/CalendarView.tsx';
import { TaskPanel } from '../components/TaskPanel.tsx';
import { FilterBar } from '../components/FilterBar.tsx';
import { ImportDialog } from '../components/ImportDialog.tsx';
import { QuickAdd } from '../components/QuickAdd.tsx';
import { BulkBar } from '../components/BulkBar.tsx';
import { openQuickActions } from '../components/CommandPalette.tsx';
import { useCreateTask } from '../lib/taskMutations.ts';
import { usePageCommands } from '../lib/commands.tsx';

export function ListPage() {
  const ws = useWsId();
  const listId = useParams().list!;
  const [params, setParams] = useSearchParams();
  const can = useCan();
  const meta = useListMeta(ws, listId);
  const tasks = useTasks(ws, listId);
  const views = useViews(ws, listId);
  const members = useMembers(ws);
  const tree = useTree(ws);
  const meId = useSession().data?.user.id;
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [newTask, setNewTask] = useState(false);
  const [expandAll, setExpandAll] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const create = useCreateTask(ws, listId);
  /** Unsaved changes to the current view's filters, sort and grouping. */
  const [draft, setDraft] = useState<Record<string, ViewConfig>>({});

  const view: View | undefined = views.data?.find((v) => v.id === params.get('view')) ?? views.data?.[0];
  const config = view ? (draft[view.id] ?? view.config) : null;
  const dirty = !!view && !!draft[view.id];

  const saveView = useWsMutation(ws, async () => {
    if (!view || !draft[view.id]) return;
    await patch(`/w/${ws}/views/${view.id}`, { config: draft[view.id] });
    setDraft((d) => omit(d, view.id));
  });
  const addView = useWsMutation(ws, async (input: { name: string; type: View['type'] }) => {
    const { view: v } = await post<{ view: View }>(`/w/${ws}/views`, {
      listId,
      ...input,
      config: { filters: [], sort: null, groupBy: input.type === 'board' ? 'status' : null, showSubtasks: false },
    });
    setParams((p) => (p.set('view', v.id), p));
  });
  const removeView = useWsMutation(ws, (id: string) => del(`/w/${ws}/views/${id}`));

  const showClosed = config?.showClosed ?? false;
  const shown = useMemo(
    () => (meta.data && tasks.data ? visibleTasks(tasks.data, { showClosed }, meta.data) : []),
    [meta.data, tasks.data, showClosed],
  );
  const groups = useMemo(() => {
    if (!meta.data || !tasks.data || !config || !view) return [];
    return groupVisibleTasks(shown, config, view.type, meta.data, members.data ?? [], meId);
  }, [meta.data, tasks.data, shown, config, view, members.data, meId]);
  const hiddenClosed = useMemo(
    () => (meta.data && tasks.data ? closedCount(tasks.data, meta.data) : 0),
    [meta.data, tasks.data],
  );
  const hasClosedStatus = !!meta.data?.statuses.some((s) => s.category === 'closed');

  // A selection belongs to one List and view; drop what is no longer shown.
  useEffect(() => setSelected(new Set()), [listId, view?.id]);
  useEffect(() => {
    if (!tasks.data || !selected.size) return;
    const ids = new Set(tasks.data.map((t) => t.id));
    if ([...selected].some((id) => !ids.has(id))) setSelected(new Set([...selected].filter((id) => ids.has(id))));
  }, [tasks.data, selected]);

  const mine = !!config?.filters.some((f) => f.field === 'assignee' && f.op === 'is' && f.value === ME);
  usePageCommands(() => {
    if (!views.data || !config || !view) return [];
    const setCfg = (c: ViewConfig) => setDraft((d) => ({ ...d, [view.id]: c }));
    return [
      ...(can('tasks.create') ? [{ id: 'new-task', group: 'Actions' as const, label: `New task in ${meta.data?.list.name ?? 'this List'}`, keywords: 'add create', run: () => setNewTask(true) }] : []),
      ...views.data
        .filter((v) => v.id !== view.id)
        .map((v) => ({ id: `view:${v.id}`, group: 'Actions' as const, label: `Switch to ${v.name} view`, keywords: v.type, run: () => setParams((p) => (p.set('view', v.id), p.delete('task'), p)) })),
      {
        id: 'mine',
        group: 'Actions' as const,
        label: mine ? 'Show everyone’s tasks' : 'Show tasks assigned to me',
        keywords: 'filter assigned me mine',
        run: () =>
          setCfg({
            ...config,
            filters: mine ? config.filters.filter((f) => !(f.field === 'assignee' && f.op === 'is' && f.value === ME)) : [...config.filters, { field: 'assignee', op: 'is', value: ME }],
          }),
      },
      ...(hasClosedStatus
        ? [{ id: 'closed', group: 'Actions' as const, label: config.showClosed ? 'Hide closed tasks' : 'Show closed tasks', keywords: 'closed archive', run: () => setCfg({ ...config, showClosed: !config.showClosed }) }]
        : []),
      ...(can('tasks.create') ? [{ id: 'import', group: 'Actions' as const, label: 'Import tasks', keywords: 'csv', run: () => setImporting(true) }] : []),
    ];
  }, [views.data, view?.id, config, mine, hasClosedStatus, meta.data]);

  if (meta.error) return <div className="empty">{(meta.error as Error).message}</div>;
  if (!meta.data || !views.data || !config || !view) return <div className="center muted">Loading…</div>;

  const openTask = params.get('task');
  const setConfig = (c: ViewConfig) => setDraft((d) => ({ ...d, [view.id]: c }));
  const space = meta.data.space;
  const folder = tree.data?.folders.find((f) => f.id === meta.data.list.folderId);

  return (
    <div className="list-page">
      <header className="page-head">
        <div className="crumbs muted small">
          <span className="space-dot" style={{ background: space.color }} /> {space.name}
          {folder && <> / {folder.name}</>}
        </div>
        <div className="head-row">
          <h1>{meta.data.list.name}</h1>
          <div className="head-actions">
            <button className="btn small ghost kbd-btn" onClick={openQuickActions} title="Quick actions">
              Quick actions <kbd>Ctrl K</kbd>
            </button>
            <a className="btn small ghost" href={`/api/w/${ws}/lists/${listId}/export.csv`} download>
              Export CSV
            </a>
            {can('tasks.create') && (
              <button className="btn small ghost" onClick={() => setImporting(true)}>
                Import
              </button>
            )}
            {can('tasks.create') && (
              <button className="btn small primary" onClick={() => setNewTask(true)}>
                + New task
              </button>
            )}
          </div>
        </div>
      </header>
      {importing && <ImportDialog ws={ws} listId={listId} onClose={() => setImporting(false)} />}
      {newTask && (
        <div className="new-task-bar">
          <QuickAdd meta={meta.data} members={members.data ?? []} onCreate={(body) => create.mutate(body)} onClose={() => setNewTask(false)} />
        </div>
      )}

      <div className="view-tabs">
        {views.data.map((v) => (
          <button
            key={v.id}
            className={`tab ${v.id === view.id ? 'active' : ''}`}
            onClick={() => setParams((p) => (p.set('view', v.id), p.delete('task'), p))}
            onDoubleClick={() =>
              can('views.manage') && views.data.length > 1 && confirm(`Delete the view "${v.name}"?`) && removeView.mutate(v.id)
            }
            title={can('views.manage') ? 'Double-click to delete' : undefined}
          >
            <span className="tab-icon">{v.type === 'board' ? '▥' : v.type === 'calendar' ? '▦' : '☰'}</span>
            {v.name}
          </button>
        ))}
        {can('views.manage') &&
          (adding ? (
            <span className="add-view">
              <button className="btn small" onClick={() => (addView.mutate({ name: 'Board', type: 'board' }), setAdding(false))}>
                ▥ Board
              </button>
              <button className="btn small" onClick={() => (addView.mutate({ name: 'List', type: 'list' }), setAdding(false))}>
                ☰ List
              </button>
              <button className="btn small" onClick={() => (addView.mutate({ name: 'Calendar', type: 'calendar' }), setAdding(false))}>
                ▦ Calendar
              </button>
              <button className="btn small ghost" onClick={() => setAdding(false)}>
                Cancel
              </button>
            </span>
          ) : (
            <button className="tab add" onClick={() => setAdding(true)}>
              + View
            </button>
          ))}
      </div>

      <div className="toolbar">
        <FilterBar config={config} meta={meta.data} members={members.data ?? []} onChange={setConfig} />
        {view.type !== 'calendar' && (
          <label className="tool">
            Group
            <select value={config.groupBy ?? ''} onChange={(e) => setConfig({ ...config, groupBy: e.target.value || null })}>
              {groupOptions(meta.data)
                .filter((o) => view.type === 'list' || o.value !== '')
                .map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
            </select>
          </label>
        )}
        {view.type !== 'calendar' && (
          <label className="tool">
            Sort
            <select
              value={config.sort?.field ?? ''}
              onChange={(e) => setConfig({ ...config, sort: e.target.value ? { field: e.target.value, dir: config.sort?.dir ?? 'asc' } : null })}
            >
              {sortOptions(meta.data).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            {config.sort && (
              <button className="icon-btn" onClick={() => setConfig({ ...config, sort: { ...config.sort!, dir: config.sort!.dir === 'asc' ? 'desc' : 'asc' } })}>
                {config.sort.dir === 'asc' ? '↑' : '↓'}
              </button>
            )}
          </label>
        )}
        {meta.data.drips.subtasks && (
          <label className="tool">
            <input type="checkbox" checked={config.showSubtasks} onChange={(e) => setConfig({ ...config, showSubtasks: e.target.checked })} />
            Subtasks
          </label>
        )}
        {hasClosedStatus && (
          <label className={`chip-btn${config.showClosed ? ' on' : ''}`}>
            <input type="checkbox" className="sr-only" checked={config.showClosed} onChange={(e) => setConfig({ ...config, showClosed: e.target.checked })} />
            Show closed{hiddenClosed > 0 && <> · {hiddenClosed}</>}
          </label>
        )}
        {view.type === 'list' && meta.data.drips.subtasks && !config.showSubtasks && shown.some((t) => t.parentTaskId) && (
          <button className="chip-btn" onClick={() => setExpandAll(!expandAll)}>
            {expandAll ? 'Collapse all' : 'Expand all'}
          </button>
        )}
        {dirty && (
          <span className="tool">
            {can('views.manage') && (
              <button className="btn small primary" onClick={() => saveView.mutate(undefined)}>
                Save view
              </button>
            )}
            <button className="btn small ghost" onClick={() => setDraft((d) => omit(d, view.id))}>
              Reset
            </button>
          </span>
        )}
      </div>

      {tasks.data && tasks.data.length === 0 ? (
        <div className="empty-state">
          <h2>No tasks yet</h2>
          <p className="muted">Add the first task, or bring tasks in from a CSV file.</p>
          {can('tasks.create') && (
            <div className="row-gap">
              <button className="btn primary" onClick={() => setNewTask(true)}>
                + New task
              </button>
              <button className="btn ghost" onClick={() => setImporting(true)}>
                Import
              </button>
            </div>
          )}
        </div>
      ) : view.type !== 'calendar' && groups.every((g) => g.tasks.length === 0) && (config.filters.length > 0 || (!config.showClosed && hiddenClosed > 0)) ? (
        <div className="empty-state">
          <h2>Nothing to show</h2>
          <p className="muted">
            {config.filters.length > 0 ? 'No task matches these filters.' : `All ${hiddenClosed} task${hiddenClosed === 1 ? ' is' : 's are'} closed.`}
          </p>
          <div className="row-gap">
            {config.filters.length > 0 && (
              <button className="btn" onClick={() => setConfig({ ...config, filters: [] })}>
                Clear filters
              </button>
            )}
            {hiddenClosed > 0 && !config.showClosed && (
              <button className="btn ghost" onClick={() => setConfig({ ...config, showClosed: true })}>
                Show closed tasks
              </button>
            )}
          </div>
        </div>
      ) : view.type === 'calendar' ? (
        <CalendarView ws={ws} listId={listId} meta={meta.data} tasks={groups.flatMap((g) => g.tasks)} />
      ) : view.type === 'board' ? (
        <BoardView ws={ws} listId={listId} meta={meta.data} groups={groups} members={members.data ?? []} manualOrder={!config.sort} />
      ) : (
        <ListView
          ws={ws}
          listId={listId}
          meta={meta.data}
          groups={groups}
          members={members.data ?? []}
          allTasks={shown}
          manualOrder={!config.sort && !config.groupBy}
          tree={!!meta.data.drips.subtasks && !config.showSubtasks}
          expandAll={expandAll}
          selected={selected}
          onSelect={setSelected}
        />
      )}
      {selected.size > 0 && <BulkBar ws={ws} listId={listId} meta={meta.data} taskIds={[...selected]} onClear={() => setSelected(new Set())} />}

      {openTask && <TaskPanel ws={ws} taskId={openTask} listId={listId} meta={meta.data} onClose={() => setParams((p) => (p.delete('task'), p))} />}
    </div>
  );
}

function omit<T extends object>(o: T, key: string): T {
  const { [key]: _drop, ...rest } = o as Record<string, unknown>;
  return rest as T;
}
