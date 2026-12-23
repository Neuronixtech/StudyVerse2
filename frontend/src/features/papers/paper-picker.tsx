"use client";
import { useState } from "react";
import {
  BankFilters,
  BankQuestionList,
  BankQuestionModal,
  useBankFilters,
  useBankSearch,
} from "@/features/question-bank/question-bank-browser";
import { Pager } from "@/features/taxonomy/taxonomy-shared";
import { Callout, Card, CardHeader } from "@/components/ui/feedback";
import { FORMATS } from "@/lib/question-bank-client";
import type { Section, Selection } from "./paper-model";
import { fromBank } from "./paper-model";

export function PaperPicker({
  categoryId,
  versionId,
  section,
  subjects,
  selected,
  elsewhere,
  toggle,
}: {
  categoryId: string;
  versionId: string;
  section: Section;
  subjects: string[];
  /** Questions of the current section. */
  selected: ReadonlySet<string>;
  /** Questions of the other sections, with the name of the section that owns each. */
  elsewhere: ReadonlyMap<string, string>;
  toggle: (q: Selection) => void;
}) {
  const { filters, set, page } = useBankFilters({
    categoryId,
    versionId,
    offeringId: section.offeringId ?? undefined,
  });
  const scoped = {
    ...filters,
    offeringIds: subjects,
    format: section.format ? FORMATS.filter((f) => f === section.format) : filters.format,
  };
  const results = useBankSearch(scoped);
  const [preview, setPreview] = useState<string | null>(null);
  return (
    <Card className="self-start">
      <CardHeader title={"Questions for " + section.title} />
      <details className="p-4">
        <summary>Filter questions</summary>
        <BankFilters
          fixedSyllabus
          categories={[]}
          fixedFormat={!!section.format}
          fixedOffering={!!section.offeringId}
          filters={scoped}
          onChange={set}
          counts={results.data?.counts}
        />
      </details>
      {results.problem ? (
        <Callout tone="danger">{results.problem.message}</Callout>
      ) : (
        <BankQuestionList
          page={results.data}
          loading={results.loading}
          onPreview={setPreview}
          selection={{
            selected,
            unavailable: (id) => {
              const owner = elsewhere.get(id);
              return owner && "Already added to " + owner;
            },
            onToggle: (id) => {
              const row = results.data?.items.find((q) => q.id === id);
              if (row) toggle(fromBank(row));
            },
          }}
        />
      )}
      <Pager page={results.data} onOffset={page} />
      <BankQuestionModal itemId={preview} onClose={() => setPreview(null)} />
    </Card>
  );
}
