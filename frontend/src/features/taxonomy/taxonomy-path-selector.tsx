"use client";

import { useEffect, useState } from "react";
import { Field, Select } from "@/components/ui/form";
import { Callout } from "@/components/ui/feedback";
import { problemOf, taxonomySelectors, type Option, type PathOption } from "@/lib/taxonomy-client";
import { RemotePicker, type PickerLoad } from "./remote-picker";

/** A placement in a published syllabus edition. Deeper levels are optional. */
export type TaxonomyPlacement = {
  categoryId: string;
  versionId: string;
  offeringId?: string;
  chapterId?: string;
  topicId?: string;
};
type Key = keyof TaxonomyPlacement;
const ORDER: Key[] = ["categoryId", "versionId", "offeringId", "chapterId", "topicId"];
const DEPTHS = { path: 2, offering: 3, chapter: 4, topic: 5 } as const;

/**
 * Loads one level of options for `parent`, keeping the result with the parent it was
 * loaded for, so a stale response never shows under a newer choice.
 */
export function useTaxonomyOptions<T>(parent: string | null, load: (parent: string) => Promise<T[]>) {
  const [state, setState] = useState<{ parent: string; items: T[]; error?: string } | null>(null);
  useEffect(() => {
    if (parent === null) return;
    let live = true;
    load(parent).then(
      (items) => {
        if (live) setState({ parent, items });
      },
      (err: unknown) => {
        if (live) setState({ parent, items: [], error: problemOf(err).message });
      },
    );
    return () => {
      live = false;
    };
  }, [parent, load]);
  const current = parent !== null && state?.parent === parent ? state : null;
  return { items: current?.items ?? [], loading: parent !== null && !current, error: current?.error };
}

const loadCategories: PickerLoad<{ id: string; name: string }> = (params) => taxonomySelectors.categories(params);
const pathName = (p: PathOption) =>
  [p.syllabus, p.academicYear, p.board?.name, p.level?.name, `edition ${p.edition}`].filter(Boolean).join(" · ");
const coded = (o: Option) => ({ id: o.id, name: o.code ? `${o.code} · ${o.name}` : o.name });

/**
 * Dependent selectors from exam category down to topic, over the read-only taxonomy
 * selector API (taxonomy.manage or question.read). Each choice clears the levels below
 * it and the next list comes from the server, so a placement never mixes categories or
 * editions. Categories and syllabi are searched and paged on the server, so lists of
 * any length stay reachable. Only active editions are offered for a new placement:
 * drafts and retired editions never appear here.
 */
export function TaxonomyPathSelector({
  value,
  onChange,
  depth = "topic",
  disabled,
}: {
  value: Partial<TaxonomyPlacement>;
  onChange: (next: Partial<TaxonomyPlacement>) => void;
  /** The deepest level offered. */
  depth?: keyof typeof DEPTHS;
  disabled?: boolean;
}) {
  const levels = DEPTHS[depth];
  const at = (key: Key) => (ORDER.indexOf(key) < levels ? (value[key] ?? null) : null);
  const categoryId = at("categoryId");
  const offerings = useTaxonomyOptions(levels >= 3 ? at("versionId") : null, taxonomySelectors.offerings);
  const chapters = useTaxonomyOptions(levels >= 4 ? at("offeringId") : null, taxonomySelectors.chapters);
  const topics = useTaxonomyOptions(levels >= 5 ? at("chapterId") : null, taxonomySelectors.topics);

  const pick = (level: Key, id: string) => {
    const next: Partial<TaxonomyPlacement> = {};
    for (const key of ORDER) {
      if (key === level) {
        if (id) next[key] = id;
        break;
      }
      if (value[key]) next[key] = value[key];
    }
    onChange(next);
  };

  const control = (
    label: string,
    key: Key,
    state: { items: { id: string; name: string }[]; loading: boolean },
    enabled: boolean,
  ) => (
    <Field label={label}>
      {(props) => (
        <Select
          {...props}
          value={value[key] ?? ""}
          disabled={disabled || !enabled || state.loading}
          onChange={(e) => pick(key, e.target.value)}
        >
          <option value="">
            {state.loading ? "Loading…" : enabled && !state.items.length ? "None available" : "Choose…"}
          </option>
          {state.items.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );

  const error = [offerings, chapters, topics].find((s) => s.error)?.error;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <RemotePicker
          label="Exam category"
          value={value.categoryId ?? ""}
          onChange={(id) => pick("categoryId", id)}
          load={loadCategories}
          name={(c) => c.name}
          none="Choose…"
          disabled={disabled}
        />
        <RemotePicker<PathOption & { id: string }>
          label="Syllabus"
          value={value.versionId ?? ""}
          onChange={(id) => pick("versionId", id)}
          scope={categoryId ?? ""}
          load={(params) =>
            categoryId
              ? taxonomySelectors
                  .paths({ ...params, categoryId })
                  .then((page) => ({ ...page, items: page.items.map((p) => ({ ...p, id: p.versionId })) }))
              : Promise.resolve({ items: [], total: 0, limit: params.limit, offset: 0 })
          }
          name={pathName}
          none="Choose…"
          disabled={disabled || !categoryId}
        />
        {levels >= 3 && control("Subject", "offeringId", offerings, !!value.versionId)}
        {levels >= 4 && control("Chapter", "chapterId", { ...chapters, items: chapters.items.map(coded) }, !!value.offeringId)}
        {levels >= 5 && control("Topic", "topicId", { ...topics, items: topics.items.map(coded) }, !!value.chapterId)}
      </div>
      {error && (
        <Callout tone="danger" title="Taxonomy could not be loaded">
          {error}
        </Callout>
      )}
    </div>
  );
}
