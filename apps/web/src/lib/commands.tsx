import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

/** One entry in the Ctrl K quick actions menu. */
export interface Command {
  id: string;
  label: string;
  /** Section heading the entry is listed under. */
  group: 'Actions' | 'Go to';
  /** Extra words the filter matches, e.g. "board" for "Switch to Board view". */
  keywords?: string;
  run: () => void;
}

const Ctx = createContext<{ page: Command[]; setPage: (c: Command[]) => void } | null>(null);

/** Holds the actions the open page offers, so the workspace-wide menu can list them. */
export function CommandsProvider({ children }: { children: ReactNode }) {
  const [page, setPage] = useState<Command[]>([]);
  return <Ctx.Provider value={{ page, setPage }}>{children}</Ctx.Provider>;
}

export function usePageCommandList() {
  return useContext(Ctx)?.page ?? [];
}

/**
 * Offers `commands` in the quick actions menu while the calling page is open.
 * `deps` decides when the list is rebuilt, as with useEffect.
 */
export function usePageCommands(build: () => Command[], deps: unknown[]) {
  const ctx = useContext(Ctx);
  const setPage = ctx?.setPage;
  useEffect(() => {
    if (!setPage) return;
    setPage(build());
    return () => setPage([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setPage, ...deps]);
}
