import { useRef, useState } from 'react';

/** A text box that commits on Enter or blur, and cancels on Escape. */
export function InlineInput({
  placeholder,
  initial = '',
  onDone,
  className = 'inline-input',
  keepOpen = false,
}: {
  placeholder?: string;
  initial?: string;
  onDone: (value: string | null) => void;
  className?: string;
  /** Clear and stay focused after Enter, for adding several in a row. */
  keepOpen?: boolean;
}) {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v?.trim() ? v.trim() : null);
  };
  return (
    <input
      autoFocus
      className={className}
      placeholder={placeholder}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && keepOpen && value.trim()) {
          onDone(value.trim());
          setValue('');
          return;
        }
        if (e.key === 'Enter') finish(value);
        if (e.key === 'Escape') finish(null);
      }}
      onBlur={() => finish(keepOpen ? null : value)}
    />
  );
}
