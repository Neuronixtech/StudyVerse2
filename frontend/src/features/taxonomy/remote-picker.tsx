"use client";

import { useContext, useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { accessLost, problemOf, type Page, type Problem } from "@/lib/taxonomy-client";
import { AccessContext, LoadProblem } from "./taxonomy-shared";

/** One page of choices. The API caps a page at 100; 50 keeps the list readable. */
export const PICKER_PAGE = 50;
export type PickerLoad<T> = (params: { q?: string; limit: number; offset: number }) => Promise<Page<T>>;

type Loaded<T> = { base: string; items: T[]; total: number; problem?: Problem };

/**
 * A select over a server list that can be longer than one page. The first page loads
 * when the list is needed; when there is more, a search narrows the list on the server
 * and "Show more" loads the next page, so every entry can be found. The chosen entry
 * stays shown when a search hides it.
 */
export function RemotePicker<T extends { id: string }>({
  label,
  value,
  onChange,
  load,
  name,
  none,
  scope = "",
  exclude,
  emptyContent,
  exhaustedContent,
  required,
  disabled,
  error,
  hint,
  className,
}: {
  label: string;
  value: string;
  onChange: (id: string) => void;
  load: PickerLoad<T>;
  name: (item: T) => string;
  /** The empty choice, for example "Choose…" or "All categories". */
  none: string;
  /** Changes whenever the list's own filters change, for example a parent choice. */
  scope?: string;
  /** Entries to leave out, for example subjects already added. */
  exclude?: ReadonlySet<string>;
  /** Offered only when an unfiltered list loads successfully with zero entries. */
  emptyContent?: ReactNode;
  /** Shown when there are entries and `exclude` leaves out all of them. */
  exhaustedContent?: ReactNode;
  required?: boolean;
  disabled?: boolean;
  error?: string;
  hint?: string;
  className?: string;
}) {
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [state, setState] = useState<Loaded<T> | null>(null);
  const [more, setMore] = useState(false);
  const [chosen, setChosen] = useState<{ id: string; label: string } | null>(null);
  const [round, setRound] = useState(0);
  const lost = useContext(AccessContext);
  const base = `${scope}\u0000${search}\u0000${round}`;

  // Searches as the user types, after a short pause.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);

  useEffect(() => {
    let live = true;
    load({ q: search || undefined, limit: PICKER_PAGE, offset: 0 }).then(
      (page) => {
        if (live) setState({ base, items: page.items, total: page.total });
      },
      (err: unknown) => {
        const problem = problemOf(err);
        if (accessLost(problem)) lost(problem);
        if (live) setState({ base, items: [], total: 0, problem });
      },
    );
    return () => {
      live = false;
    };
    // `load` is rebuilt each render from the values that make up `base`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base]);

  const current = state?.base === base ? state : null;
  const items = current?.items ?? [];
  const loading = !current;

  async function showMore() {
    if (!current) return;
    setMore(true);
    try {
      const page = await load({ q: search || undefined, limit: PICKER_PAGE, offset: current.items.length });
      setState((s) => (s && s.base === base ? { ...s, items: [...s.items, ...page.items], total: page.total } : s));
    } catch (err) {
      const problem = problemOf(err);
      if (accessLost(problem)) lost(problem);
      setState((s) => (s && s.base === base ? { ...s, problem } : s));
    } finally {
      setMore(false);
    }
  }

  const visible = exclude ? items.filter((item) => !exclude.has(item.id)) : items;
  const remembered = value && chosen?.id === value && !visible.some((item) => item.id === value) ? chosen : null;
  const partial = !!current && current.items.length < current.total;
  const searchable = partial || search !== "" || text !== "";

  return (
    <div className={className} data-remote-picker="">
      <Field label={label} required={required} error={error} hint={hint}>
        {(props) => (
          <Select
            {...props}
            value={value}
            required={required}
            disabled={disabled || (loading && !value)}
            onChange={(e) => {
              const id = e.target.value;
              const item = visible.find((entry) => entry.id === id);
              setChosen(item ? { id, label: name(item) } : null);
              onChange(id);
            }}
          >
            <option value="">{loading && !value ? "Loading…" : none}</option>
            {remembered && <option value={remembered.id}>{remembered.label}</option>}
            {visible.map((item) => (
              <option key={item.id} value={item.id}>
                {name(item)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {searchable && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Input
            type="search"
            aria-label={`Search ${label.toLowerCase()}`}
            placeholder="Type to search…"
            value={text}
            maxLength={100}
            disabled={disabled}
            onChange={(e) => setText(e.target.value)}
            className="h-8 min-w-0 flex-1 text-sm"
          />
          {current && (
            <span className="text-xs text-slate-500" aria-live="polite">
              {current.total ? `${current.items.length} of ${current.total}` : "No matches"}
            </span>
          )}
          {partial && (
            <Button type="button" size="sm" variant="secondary" disabled={disabled || more} onClick={() => void showMore()}>
              {more ? "Loading…" : "Show more"}
            </Button>
          )}
        </div>
      )}
      {current && !current.problem && !current.total && !text && !search && emptyContent}
      {current && !current.problem && !!current.total && !partial && !visible.length && !text && !search && exhaustedContent}
      <LoadProblem problem={current?.problem} onRetry={() => setRound((r) => r + 1)} what={label} />
    </div>
  );
}
