import { useState } from 'react';
import { missingRequired } from '@drippy/shared';
import type { ListMeta, Member } from '../lib/api.ts';
import { InlineInput } from './InlineInput.tsx';
import { FieldValue } from './TaskBits.tsx';

/**
 * Adds tasks by name. When the List has required fields that `preset` does
 * not already fill, it also asks for those before creating the task.
 */
export function QuickAdd({
  meta,
  members,
  preset,
  placeholder = 'Task name, then Enter',
  className,
  onCreate,
  onClose,
}: {
  meta: ListMeta;
  members: Member[];
  /** Values the new task gets anyway, e.g. from the group it is added to. */
  preset?: Record<string, unknown> | null;
  placeholder?: string;
  className?: string;
  onCreate: (body: Record<string, unknown>) => void;
  onClose: () => void;
}) {
  const presetValues = (preset?.customValues as Record<string, unknown> | undefined) ?? {};
  const required = meta.drips.custom_fields ? missingRequired(meta.fields, presetValues) : [];
  const [title, setTitle] = useState('');
  const [values, setValues] = useState<Record<string, unknown>>({});

  if (!required.length)
    return (
      <InlineInput
        keepOpen
        className={className}
        placeholder={placeholder}
        onDone={(t) => (t === null ? onClose() : onCreate({ title: t, ...(preset ?? {}) }))}
      />
    );

  const missing = missingRequired(required, values);
  const submit = () => {
    if (!title.trim() || missing.length) return;
    onCreate({ ...(preset ?? {}), title: title.trim(), customValues: { ...presetValues, ...values } });
    setTitle('');
    setValues({});
  };
  return (
    <form
      className="quick-add"
      onSubmit={(e) => (e.preventDefault(), submit())}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
      onClick={(e) => e.stopPropagation()}
    >
      <input autoFocus className={className ?? 'inline-input'} placeholder={placeholder.replace(', then Enter', '')} value={title} onChange={(e) => setTitle(e.target.value)} />
      {required.map((f) => (
        <label key={f.id} className="quick-add-field">
          <span className="small">
            {f.name} <span className="required-mark">*</span>
          </span>
          <FieldValue field={f} value={values[f.id]} members={members} onChange={(v) => setValues((cur) => ({ ...cur, [f.id]: v }))} />
        </label>
      ))}
      <div className="row gap">
        <button className="btn small primary" disabled={!title.trim() || missing.length > 0}>
          Create
        </button>
        <button type="button" className="btn small ghost" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
