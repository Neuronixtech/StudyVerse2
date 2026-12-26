"use client";
import { Field, Segmented, Select } from "@/components/ui/form";
import { MAX_SETS, SET_LABELS, possibleSets, type Draft, type PaperSet } from "./paper-model";

const names = (n: number) => SET_LABELS.slice(0, n).join(", ").replace(/, (\w)$/, " and $1");

/** How many versions of the paper to print. */
export function SetsChoice({ draft, change }: { draft: Draft; change: (setCount: number) => void }) {
  const possible = possibleSets(draft.sections);
  const some = draft.sections.some((s) => s.questions.length);
  return (
    <Field
      label="Number of sets"
      className="min-w-0"
      error={some && possible < draft.setCount ? `These questions can make only ${possible === 1 ? "one set" : `${possible} different sets`}.` : null}
      hint={
        draft.setCount === 1
          ? "Every candidate gets the same order."
          : `Sets ${names(draft.setCount)} have the same questions. Set A keeps your order; the others change the order within each section.`
      }
    >
      {(p) => (
        <Select {...p} value={draft.setCount} onChange={(e) => change(Number(e.target.value))}>
          {Array.from({ length: MAX_SETS }, (_, i) => (
            <option key={i} value={i + 1}>
              {i ? `${i + 1} sets: ${names(i + 1)}` : "1 set"}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
}

/** Which set the page shows, and where each question of set A went. */
export function SetSwitch({ sets, value, onChange }: { sets: PaperSet[]; value: string; onChange: (label: string) => void }) {
  return (
    <Segmented
      className="flex w-full sm:inline-flex sm:w-auto"
      label="Set shown"
      value={value}
      onChange={onChange}
      options={sets.map(({ label }) => ({ value: label, label: <span className="whitespace-nowrap">Set {label}</span> }))}
    />
  );
}
export function NumberTable({ sets }: { sets: PaperSet[] }) {
  const places = sets.map(({ order }) => new Map(order.map((n, i) => [n, i + 1])));
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-semibold text-fg">Question numbers in each set</summary>
      <div className="mt-2 max-h-80 max-w-md overflow-auto rounded-lg border border-line" tabIndex={0} role="region" aria-label="Question numbers in each set">
        <table className="w-full text-center tabular-nums">
          <caption className="sr-only">Each row is one question, with its number in every set.</caption>
          <thead>
            <tr>
              {sets.map(({ label }) => (
                <th key={label} scope="col" className="sticky top-0 bg-slate-100 px-2 py-1.5 font-semibold text-fg">
                  Set {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sets[0].order.map((n) => (
              <tr key={n} className="border-t border-line">
                {places.map((place, i) => (
                  <td key={sets[i].label} className="px-2 py-1">
                    {place.get(n)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
