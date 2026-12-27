"use client";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/feedback";
import {
  BankFilters,
  BankListState,
  BankQuestionList,
  BankQuestionModal,
  useBankSearch,
  type useBankFilters,
} from "@/features/question-bank/question-bank-browser";
import { Pager } from "@/features/taxonomy/taxonomy-shared";
import { FORMATS, type QuestionFilters } from "@/lib/question-bank-client";
import { counted } from "@/lib/utils";
import { REUSE_WHEN, fromBank, reuseValid, type Draft, type Section, type Selection } from "./paper-model";

/**
 * The bank's filters as they apply to one section. The section's own subject and format
 * win; a chapter or topic is dropped where it belongs to another subject. The filters
 * themselves are kept, so they apply again in a section they fit.
 */
export function sectionFilters(filters: QuestionFilters, draft: Pick<Draft, "categoryId" | "versionId" | "subjects">, section: Section): QuestionFilters {
  const allowed = !draft.subjects.length || (!!filters.offeringId && draft.subjects.includes(filters.offeringId));
  const offeringId = section.offeringId ?? (allowed ? filters.offeringId : undefined);
  const placed = offeringId === filters.offeringId;
  return {
    ...filters,
    categoryId: draft.categoryId,
    versionId: draft.versionId,
    offeringIds: draft.subjects,
    offeringId,
    chapterId: placed ? filters.chapterId : undefined,
    topicId: placed ? filters.topicId : undefined,
    format: section.format ? FORMATS.filter((f) => f === section.format) : filters.format,
  };
}

const CANNOT_BE_PRINTED =
  "Cannot be added. Papers are printed in English only, and this question, its answer or its solution has text in another language or a symbol that cannot be printed.";

export function PaperPicker({
  draft,
  section,
  label,
  bank,
  selected,
  elsewhere,
  toggle,
  onOpenOwner,
}: {
  draft: Draft;
  section: Section;
  label: string;
  bank: ReturnType<typeof useBankFilters>;
  /** Questions of the current section. */
  selected: ReadonlySet<string>;
  /** Questions of the other sections, with the name of the section that owns each. */
  elsewhere: ReadonlyMap<string, string>;
  toggle: (q: Selection) => void;
  onOpenOwner: (itemId: string) => void;
}) {
  // A page number means nothing once the section's subject or format changes the list.
  const { policy, paperIds } = draft.reuse;
  const scope = [section.offeringId, section.format, ...draft.subjects, policy, ...paperIds].join();
  const [paged, setPaged] = useState(scope);
  const [showUsed, setShowUsed] = useState(false);
  const filters: QuestionFilters = {
    ...sectionFilters(bank.filters, draft, section),
    ...(paged !== scope && { offset: 0 }),
    ...(policy !== "ALL" && reuseValid(draft.reuse) && { reusePolicy: policy, reusePaperIds: paperIds, ...(showUsed && { showUsed }) }),
  };
  const results = useBankSearch(filters);
  const [preview, setPreview] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const page = !results.problem && results.data;
  return (
    <Card className="min-w-0 self-start">
      <div ref={top} className="scroll-mt-40" />
      <CardHeader title={"Question bank for " + label} description={page ? `${counted(page.total, "question")} to choose from` : undefined} />
      <div className="border-b border-line p-4">
        <BankFilters
          fixedSyllabus
          categories={[]}
          fixedFormat={!!section.format}
          fixedOffering={!!section.offeringId}
          filters={filters}
          epoch={bank.epoch}
          onClear={bank.clear}
          onChange={(change) => {
            setPaged(scope);
            // A chapter belongs to the subject in force, which may be the section's own.
            bank.set("chapterId" in change || "topicId" in change ? { offeringId: filters.offeringId, chapterId: filters.chapterId, ...change } : change);
          }}
          counts={results.data?.counts}
        />
      </div>
      <BankListState
        results={results}
        filters={filters}
        fixed={[...(section.offeringId ? (["offeringId"] as const) : []), ...(section.format ? (["format"] as const) : [])]}
        onClear={bank.clear}
      />
      {page && !!page.excluded && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2.5 text-sm">
          <p className="mr-auto">
            {counted(page.excluded, "matching question")} {page.excluded === 1 ? "is" : "are"} left out: used {REUSE_WHEN[policy]}.
          </p>
          <Button
            size="sm"
            variant="ghost"
            aria-pressed={showUsed}
            onClick={() => {
              setShowUsed(!showUsed);
              bank.page(0);
            }}
          >
            {showUsed ? "Hide them" : "Show them"}
          </Button>
        </div>
      )}
      {page && page.unprintable > 0 && (
        <p className="border-b border-line px-4 py-2.5 text-sm">
          {counted(page.unprintable, "matching question")} cannot be added, and {page.unprintable === 1 ? "is" : "are"} marked in the list: papers are printed in English only.
        </p>
      )}
      {page && (
        <BankQuestionList
          page={page}
          loading={results.loading}
          onPreview={setPreview}
          showCategory={false}
          selection={{
            selected,
            onOpenOwner,
            owned: elsewhere,
            unavailable: (id) => {
              const owner = elsewhere.get(id);
              if (owner) return "Already added to " + owner;
              // One already in the paper can still be unticked.
              const row = selected.has(id) ? undefined : page.items.find((q) => q.id === id);
              if (row && !row.printable) return CANNOT_BE_PRINTED;
              return row?.usage?.excluded ? "Left out of this paper" : undefined;
            },
            onToggle: (id) => {
              const row = page.items.find((q) => q.id === id);
              if (row) toggle(fromBank(row));
            },
          }}
        />
      )}
      {page && page.total > page.limit && (
        <div className="border-t border-line p-4">
          <Pager
            page={page}
            onOffset={(offset) => {
              setPaged(scope);
              bank.page(offset);
              top.current?.scrollIntoView?.({ block: "start" });
            }}
          />
        </div>
      )}
      <BankQuestionModal itemId={preview} onClose={() => setPreview(null)} />
    </Card>
  );
}
