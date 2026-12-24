"use client";
import { useRef, useState } from "react";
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
import { fromBank, type Draft, type Section, type Selection } from "./paper-model";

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
  const scope = [section.offeringId, section.format, ...draft.subjects].join();
  const [paged, setPaged] = useState(scope);
  const filters = { ...sectionFilters(bank.filters, draft, section), ...(paged !== scope && { offset: 0 }) };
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
      {page && (
        <BankQuestionList
          page={page}
          loading={results.loading}
          onPreview={setPreview}
          showCategory={false}
          selection={{
            selected,
            onOpenOwner,
            unavailable: (id) => {
              const owner = elsewhere.get(id);
              return owner && "Already added to " + owner;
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
