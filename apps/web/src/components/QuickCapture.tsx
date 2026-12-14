import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { missingRequired } from '@drippy/shared';
import { useListMeta, useMembers, useSession, useWsId } from '../lib/queries.ts';
import { useCreateTask } from '../lib/taskMutations.ts';
import { localDay } from '../lib/work.ts';
import { FieldValue, PeoplePicker, PriorityPicker } from './TaskBits.tsx';
import type { List, Priority, Tree } from '../lib/api.ts';

export function QuickCapture({ tree, lists, onClose }: { tree: Tree; lists: List[]; onClose: () => void }) {
  const path = useLocation().pathname;
  const [list, setList] = useState(lists.find((l) => path.endsWith('/' + l.id))?.id ?? lists[0]!.id);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    d.querySelector('input')?.focus();
    return () => d.close();
  }, []);
  return (
    <dialog className="capture-box" ref={dialog} onCancel={onClose} aria-label="Quick capture">
      <div className="work-tools">
        <h2 className="grow">Quick capture</h2>
        <button className="icon-btn" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </div>
      <select aria-label="Destination List" value={list} onChange={(e) => setList(e.target.value)}>
        {lists.map((l) => (
          <option key={l.id} value={l.id}>
            {tree.spaces.find((s) => s.id === l.spaceId)?.name} / {l.name}
          </option>
        ))}
      </select>
      <CaptureForm list={list} onClose={onClose} />
    </dialog>
  );
}

function CaptureForm({ list, onClose }: { list: string; onClose: () => void }) {
  const ws = useWsId();
  const me = useSession().data!.user.id;
  const members = useMembers(ws).data ?? [];
  const meta = useListMeta(ws, list);
  const create = useCreateTask(ws, list);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [priority, setPriority] = useState<Priority | null>(null);
  const [people, setPeople] = useState([me]);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const fields = meta.data?.drips.custom_fields ? meta.data.fields.filter((f) => f.required) : [];
  const ready = title.trim() && meta.data && !missingRequired(fields, values).length && !create.isPending;
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (ready)
          create.mutate(
            { title, priority, dueDate: date || null, assigneeIds: people, customValues: Object.fromEntries(fields.map((f) => [f.id, values[f.id]])) },
            { onSuccess: onClose },
          );
      }}
    >
      <input
        autoFocus
        required
        maxLength={500}
        placeholder="What needs doing?"
        aria-label="Task title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <div className="work-tools">
        <input type="date" aria-label="Due date" value={date} onChange={(e) => setDate(e.target.value)} />
        <button type="button" className="btn small" onClick={() => setDate(localDay())}>
          Today
        </button>
        <button type="button" className="btn small" onClick={() => setDate(localDay(tomorrow))}>
          Tomorrow
        </button>
      </div>
      <div className="work-tools">
        <PeoplePicker value={people} members={members} onChange={setPeople} />
        <PriorityPicker value={priority} onChange={setPriority} />
      </div>
      {fields.map((f) => (
        <div key={f.id}>
          {f.name} * <FieldValue field={f} value={values[f.id]} members={members} onChange={(v) => setValues({ ...values, [f.id]: v })} />
        </div>
      ))}
      {meta.error && <span className="error">{meta.error.message}</span>}
      <button className="btn primary" disabled={!ready}>
        Create task
      </button>
    </form>
  );
}
