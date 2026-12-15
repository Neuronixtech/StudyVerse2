"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState, Skeleton } from "@/components/ui/feedback";
import { Segmented } from "@/components/ui/form";
import {
  programmeLabel,
  taxonomyApi,
  type Board,
  type Category,
  type Level,
  type Programme,
  type Status,
} from "@/lib/taxonomy-client";
import { RemotePicker, type PickerLoad } from "./remote-picker";
import { ActiveBadge, ConfirmButton, LoadProblem, Pager, ProblemCallout, useAction, useLoad } from "./taxonomy-shared";

/** Active catalogue entries for selectors, a page at a time with server-side search. */
export const activeCategories: PickerLoad<Category> = (p) => taxonomyApi.list<Category>("categories", { ...p, status: "active" });
export const activeBoards: PickerLoad<Board> = (p) => taxonomyApi.list<Board>("boards", { ...p, status: "active" });
export const activeLevels: PickerLoad<Level> = (p) => taxonomyApi.list<Level>("levels", { ...p, status: "active" });
export const nameOf = (entry: { name: string }) => entry.name;

export function ProgrammesPanel() {
  const [categoryId, setCategoryId] = useState("");
  const [status, setStatus] = useState<Status>("active");
  const [offset, setOffset] = useState(0);
  const params = { categoryId: categoryId || undefined, status, limit: 20, offset };
  const list = useLoad(`programmes:${JSON.stringify(params)}`, () => taxonomyApi.programmes(params));
  const items = list.data?.items ?? [];

  return (
    <section aria-label="Programmes" className="space-y-4">
      <p className="text-sm text-slate-500">
        A programme is a valid combination of exam category, optional board and optional level. Syllabi are created for a
        programme, so categories with different structures (for example, competitive exams without a board) stay separate.
      </p>
      <CreateProgramme onCreated={list.reload} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <RemotePicker
          label="Filter by category"
          className="flex-1"
          value={categoryId}
          onChange={(id) => {
            setOffset(0);
            setCategoryId(id);
          }}
          load={activeCategories}
          name={nameOf}
          none="All categories"
        />
        <Segmented<Status>
          label="Show"
          value={status}
          onChange={(v) => {
            setOffset(0);
            setStatus(v);
          }}
          options={[
            { value: "active", label: "Active" },
            { value: "archived", label: "Archived" },
            { value: "all", label: "All" },
          ]}
        />
      </div>
      <LoadProblem problem={list.problem} onRetry={list.reload} what="Programmes" />
      {list.loading && !list.data ? (
        <Skeleton className="h-24 w-full" />
      ) : list.data && !items.length ? (
        <EmptyState title="No programmes here" description="Add a programme above to start a syllabus for it." />
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-surface" aria-busy={list.loading}>
          {items.map((p) => (
            <ProgrammeRow key={p.id + ":" + p.edit} programme={p} onChanged={list.reload} />
          ))}
        </ul>
      )}
      <Pager page={list.data} onOffset={setOffset} />
    </section>
  );
}

function CreateProgramme({ onCreated }: { onCreated: () => void }) {
  const [categoryId, setCategoryId] = useState("");
  const [boardId, setBoardId] = useState("");
  const [levelId, setLevelId] = useState("");
  const action = useAction();
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!categoryId) return;
    const body = { categoryId, ...(boardId ? { boardId } : {}), ...(levelId ? { levelId } : {}) };
    if (await action.run(() => taxonomyApi.create<Programme>("programmes", body), "Programme added")) {
      setBoardId("");
      setLevelId("");
      onCreated();
    }
  }
  return (
    <form onSubmit={(e) => void submit(e)} aria-label="Add programme" className="space-y-3 rounded-xl border border-line bg-surface p-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <RemotePicker
          label="Exam category"
          required
          value={categoryId}
          onChange={setCategoryId}
          load={activeCategories}
          name={nameOf}
          none="Choose…"
        />
        <RemotePicker
          label="Board"
          hint="Leave empty for board-independent programmes."
          value={boardId}
          onChange={setBoardId}
          load={activeBoards}
          name={nameOf}
          none="No board"
        />
        <RemotePicker
          label="Level"
          hint="Leave empty if the programme spans levels."
          value={levelId}
          onChange={setLevelId}
          load={activeLevels}
          name={nameOf}
          none="No level"
        />
      </div>
      <ProblemCallout problem={action.problem} />
      <Button type="submit" disabled={action.pending || !categoryId}>
        {action.pending ? "Adding…" : "Add programme"}
      </Button>
    </form>
  );
}

function ProgrammeRow({ programme, onChanged }: { programme: Programme; onChanged: () => void }) {
  const action = useAction();
  const label = programmeLabel(programme);
  async function toggle() {
    const done = await action.run(
      () => taxonomyApi.archive("programmes", programme.id, programme.edit, !programme.isActive),
      programme.isActive ? "Programme archived" : "Programme restored",
    );
    if (done) onChanged();
  }
  return (
    <li className="space-y-2 p-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <p className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <span className="font-semibold text-fg">{label}</span>
          <ActiveBadge active={programme.isActive} />
        </p>
        <ConfirmButton
          label={programme.isActive ? "Archive" : "Restore"}
          title={programme.isActive ? `Archive ${label}?` : `Restore ${label}?`}
          description={
            programme.isActive
              ? "No new syllabi can be created for it. The server refuses while an active syllabus still uses it."
              : "Its category, board and level must be active."
          }
          confirmLabel={programme.isActive ? "Archive" : "Restore"}
          danger={programme.isActive}
          disabled={action.pending}
          onConfirm={() => void toggle()}
        />
      </div>
      <ProblemCallout problem={action.problem} onReload={onChanged} />
    </li>
  );
}
