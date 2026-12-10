import { useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import type { ViewConfig } from '@drippy/shared';
import { patch, post, del, type View } from '../lib/api.ts';
import { useCan, useListMeta, useSession, useMembers, useTasks, useTree, useViews, useWsId, useWsMutation } from '../lib/queries.ts';
import { applyFilters, groupOptions, groupTasks, sortOptions, sortTasks } from '../lib/viewlogic.ts';
import { ListView } from '../components/ListView.tsx';
import { BoardView } from '../components/BoardView.tsx';
import { CalendarView } from '../components/CalendarView.tsx';
import { TaskPanel } from '../components/TaskPanel.tsx';
import { FilterBar } from '../components/FilterBar.tsx';
import { ImportDialog } from '../components/ImportDialog.tsx';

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

  const groups = useMemo(() => {
    if (!meta.data || !tasks.data || !config) return [];
    const top = config.showSubtasks ? tasks.data : tasks.data.filter((t) => !t.parentTaskId);
    const sorted = sortTasks(applyFilters(top, config, meId), config, meta.data);
    const groupBy = view?.type === 'board' ? (config.groupBy ?? 'status') : config.groupBy;
    return groupTasks(sorted, groupBy, meta.data, members.data ?? []);
  }, [meta.data, tasks.data, config, view?.type, members.data, meId]);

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
            <a className="btn small ghost" href={`/api/w/${ws}/lists/${listId}/export.csv`} download>
              Export CSV
            </a>
            {can('tasks.create') && (
              <button className="btn small ghost" onClick={() => setImporting(true)}>
                Import
              </button>
            )}
          </div>
        </div>
      </header>
      {importing && <ImportDialog ws={ws} listId={listId} onClose={() => setImporting(false)} />}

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

      {view.type === 'calendar' ? (
        <CalendarView ws={ws} listId={listId} meta={meta.data} tasks={groups.flatMap((g) => g.tasks)} />
      ) : view.type === 'board' ? (
        <BoardView ws={ws} listId={listId} meta={meta.data} groups={groups} members={members.data ?? []} manualOrder={!config.sort} />
      ) : (
        <ListView ws={ws} listId={listId} meta={meta.data} groups={groups} members={members.data ?? []} allTasks={tasks.data ?? []} manualOrder={!config.sort && !config.groupBy} />
      )}

      {openTask && <TaskPanel ws={ws} taskId={openTask} listId={listId} meta={meta.data} onClose={() => setParams((p) => (p.delete('task'), p))} />}
    </div>
  );
}

function omit<T extends object>(o: T, key: string): T {
  const { [key]: _drop, ...rest } = o as Record<string, unknown>;
  return rest as T;
}
