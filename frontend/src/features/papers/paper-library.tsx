"use client";
import { useEffect, useState } from "react";
import { FilePlus2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink, buttonClass } from "@/components/ui/button";
import { Card, EmptyState, PageHeader, Skeleton } from "@/components/ui/feedback";
import { Field, Input, Select } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/modal";
import { AccessEnded, refusalOf, useAccessWatch } from "@/features/institution/access-recovery";
import { BackLink } from "@/features/institution/institution-portal";
import { Pager, useLoad } from "@/features/taxonomy/taxonomy-shared";
import { formatInstant, institutionPortal } from "@/lib/institution-client";
import { problemOf } from "@/lib/taxonomy-client";
import { counted } from "@/lib/utils";
import { NoticeBar, StatusBadge, usePaperActions } from "./paper-actions";
import { api, examDate, marksText, type LibraryFilters, type PaperRow } from "./paper-model";
import { PageProblem } from "./paper-problem";

const when = (p: PaperRow) =>
  p.status === "DRAFT"
    ? "Changed " + formatInstant(p.updatedAt)
    : `Finalized ${formatInstant(p.finalizedAt!)}${p.archivedAt ? `, archived ${formatInstant(p.archivedAt)}` : ""}`;

/** My Question Papers: drafts and finalized papers, and archived ones when asked for. */
export function Library() {
  const [text, setText] = useState("");
  const [filters, setFilters] = useState<LibraryFilters>({ offset: 0 });
  const [discarding, setDiscarding] = useState<PaperRow | null>(null);
  const [ended, setEnded] = useState(false);
  const rows = useLoad(ended ? null : JSON.stringify(filters), () => api.list(filters));
  const categories = useLoad(ended ? null : "categories", institutionPortal.categories);
  useAccessWatch(!!rows.data && !ended, (refusal) => refusal === "subscription" && setEnded(true));
  /** A page that lost its last paper gives way to the one before it. */
  const refresh = () => {
    if (rows.data?.items.length === 1 && filters.offset) setFilters((f) => ({ ...f, offset: Math.max(0, f.offset - rows.data!.limit) }));
    else rows.reload();
  };
  const actions = usePaperActions({ onChanged: refresh, onEnded: () => setEnded(true) });
  const filter = (patch: Partial<LibraryFilters>) => {
    actions.setNotice(null);
    setFilters((f) => ({ ...f, ...patch, offset: 0 }));
  };
  useEffect(() => {
    const q = text.trim() || undefined;
    const t = setTimeout(() => setFilters((f) => (f.q === q ? f : { ...f, q, offset: 0 })), 300);
    return () => clearTimeout(t);
  }, [text]);

  async function discard(paper: PaperRow) {
    try {
      await api.discard(paper.id, paper.edit);
      actions.setNotice({ text: "Draft discarded." });
      refresh();
    } catch (e) {
      const problem = problemOf(e);
      actions.setNotice({
        failed: true,
        text:
          problem.code === "paper_finalized"
            ? "Not discarded: the paper has been finalized since this list was loaded. You can archive it instead."
            : problem.status === 409
              ? "Not discarded: the paper was changed since this list was loaded. Check it, then discard again."
              : "Not discarded. " + problem.message,
      });
      rows.reload();
    }
  }
  const inactive = ended || (rows.problem && refusalOf(rows.problem) === "subscription");
  const filtered = !!(filters.q || filters.categoryId || filters.method || filters.status);
  const several = (categories.data?.items.length ?? 0) > 1;
  return (
    <>
      <BackLink />
      <PageHeader
        title="My Question Papers"
        description="Drafts can be edited until you finalize them. Finalized papers never change."
        actions={
          !inactive && (
            <ButtonLink href="/institution/papers/new">
              <FilePlus2 aria-hidden /> Create Question Paper
            </ButtonLink>
          )
        }
      />
      {!inactive && <NoticeBar notice={actions.notice} />}
      {inactive ? (
        <AccessEnded
          onRetry={() => {
            setEnded(false);
            rows.reload();
          }}
        />
      ) : rows.problem ? (
        <PageProblem problem={rows.problem} onRetry={rows.reload} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-[2fr_1fr_1fr_1fr_1fr]">
            <Field label="Search by title" className="col-span-2 lg:col-span-1">
              {(p) => <Input {...p} type="search" maxLength={200} placeholder="Examination title" value={text} onChange={(e) => setText(e.target.value)} />}
            </Field>
            <Field label="Show">
              {(p) => (
                <Select {...p} value={filters.status ?? ""} onChange={(e) => filter({ status: (e.target.value || undefined) as LibraryFilters["status"] })}>
                  <option value="">Not archived</option>
                  <option value="DRAFT">Drafts</option>
                  <option value="FINAL">Finalized</option>
                  <option value="ARCHIVED">Archived</option>
                </Select>
              )}
            </Field>
            {several && (
              <Field label="Exam category">
                {(p) => (
                  <Select {...p} value={filters.categoryId ?? ""} onChange={(e) => filter({ categoryId: e.target.value || undefined })}>
                    <option value="">All categories</option>
                    {categories.data?.items.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            )}
            <Field label="Questions chosen">
              {(p) => (
                <Select {...p} value={filters.method ?? ""} onChange={(e) => filter({ method: (e.target.value || undefined) as LibraryFilters["method"] })}>
                  <option value="">Any way</option>
                  <option value="MANUAL">By hand</option>
                  <option value="RANDOM">At random</option>
                  <option value="MIXED">Both ways</option>
                  <option value="EXPERT">Photon Expert</option>
                </Select>
              )}
            </Field>
            <Field label="Sort by" className={several ? undefined : "col-span-2 lg:col-span-1"}>
              {(p) => (
                <Select {...p} value={filters.sort ?? "recent"} onChange={(e) => filter({ sort: e.target.value as LibraryFilters["sort"] })}>
                  <option value="recent">Newest first</option>
                  <option value="oldest">Oldest first</option>
                  <option value="title">Title</option>
                </Select>
              )}
            </Field>
          </div>
          {!rows.data ? (
            <Skeleton className="h-40" />
          ) : !rows.data.total ? (
            filtered ? (
              <EmptyState
                icon={<FilePlus2 />}
                title={filters.status === "ARCHIVED" && !filters.q ? "No archived papers" : "No paper matches"}
                description={filters.status === "ARCHIVED" && !filters.q ? "Archive a finalized paper to keep it here, out of the way." : "Try another title, or show other papers."}
              />
            ) : (
              <EmptyState
                icon={<FilePlus2 />}
                title="No question papers yet"
                description="Enter the examination details, choose questions, then review the paper as candidates will see it."
              />
            )
          ) : (
            <>
              <Card>
                <ul className="divide-y divide-line">
                  {rows.data.items.map((p) => {
                    const name = p.title || "Untitled paper";
                    const about = { "aria-describedby": "paper-" + p.id };
                    // A separate document drops the retained Next.js editor and its source-year labels.
                    const view = (
                      <a className={buttonClass({ variant: p.status === "DRAFT" ? "secondary" : "primary", size: "sm" })} href={"/institution/papers/" + p.id + "/preview"} {...about}>
                        {p.status === "DRAFT" ? "Preview" : "View"}
                      </a>
                    );
                    return (
                      <li key={p.id} className="flex flex-col gap-3 p-4 sm:p-5 lg:flex-row lg:items-center">
                        <div className="min-w-0 flex-1 text-sm">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <h2 id={"paper-" + p.id} className="min-w-0 text-base font-bold wrap-anywhere">
                              {name}
                            </h2>
                            <StatusBadge status={p.status} />
                          </div>
                          {p.template && (
                            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span className="min-w-0 wrap-anywhere">Photon Expert · {p.template.name}</span>
                              {p.changes.length > 0 && (
                                <Badge tone="violet" size="xs">
                                  Customized
                                </Badge>
                              )}
                            </p>
                          )}
                          <p className="wrap-anywhere">
                            {p.category} · {p.subjects.join(", ") || "All subjects"}
                            {p.examDate && ` · Examination on ${examDate(p.examDate)}`}
                          </p>
                          <p>
                            {counted(p.presented, "question")}
                            {p.method === "RANDOM" ? " drawn at random" : p.method === "MIXED" ? ", some drawn at random" : ""} · {marksText(p.total)}
                            {p.setCount > 1 && ` · ${p.setCount} sets`}
                          </p>
                          <p>{when(p)}</p>
                        </div>
                        <div className="flex shrink-0 flex-wrap gap-2">
                          {p.status === "DRAFT" && (
                            <ButtonLink size="sm" href={"/institution/papers/" + p.id + "/edit"} {...about}>
                              Edit draft
                            </ButtonLink>
                          )}
                          {view}
                          <Button variant="secondary" size="sm" disabled={actions.busy} onClick={() => void actions.run("duplicate", p.id)} {...about}>
                            Duplicate
                          </Button>
                          {p.status === "DRAFT" ? (
                            <Button variant="ghost" size="sm" className="text-red-700 dark:text-red-300" onClick={() => setDiscarding(p)} {...about}>
                              Discard
                            </Button>
                          ) : (
                            <Button variant="ghost" size="sm" disabled={actions.busy} onClick={() => void actions.run(p.status === "FINAL" ? "archive" : "restore", p.id)} {...about}>
                              {p.status === "FINAL" ? "Archive" : "Restore"}
                            </Button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </Card>
              <Pager page={rows.data} onOffset={(offset) => setFilters((f) => ({ ...f, offset }))} />
            </>
          )}
        </>
      )}
      <ConfirmDialog
        open={!!discarding}
        tone="danger"
        title={`Discard “${discarding?.title || "Untitled paper"}”?`}
        description={
          discarding &&
          `This permanently deletes the draft with its ${counted(discarding.presented, "question")} and settings. It cannot be undone. The questions stay in the question bank.`
        }
        confirmLabel="Discard draft"
        onClose={() => setDiscarding(null)}
        onConfirm={() => {
          if (discarding) void discard(discarding);
          setDiscarding(null);
        }}
      />
      {actions.dialog}
    </>
  );
}
