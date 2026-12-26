import { useContext, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { slugify, taxonomyApi, type Category } from "@/lib/taxonomy-client";
import { activeCategories } from "./programmes-panel";
import { LoadProblem, OwnerContext, Pager, ProblemCallout, useAction, useLoad } from "./taxonomy-shared";

export function SyllabusCategoryField({ value, onChange, error }: {
  value: string;
  onChange: (id: string) => void;
  error?: string;
}) {
  const owner = useContext(OwnerContext);
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const action = useAction();
  const name = text.trim();
  const slug = slugify(name);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(name), 200);
    return () => clearTimeout(timer);
  }, [name]);

  const searching = !value && !!name && name === query;
  const matches = useLoad(searching ? JSON.stringify([query, offset]) : null, () =>
    activeCategories({ q: query.slice(0, 100), limit: 10, offset }),
  );
  const exact = matches.data?.items.some((item) => item.name.toLowerCase() === name.toLowerCase());
  function choose(category: Category) {
    setText(category.name);
    onChange(category.id);
    action.clear();
  }
  async function add() {
    const category = await action.run(() => taxonomyApi.create<Category>("categories", { name, slug }), "Category added");
    if (category) choose(category);
    else matches.reload();
  }

  return (
    <div className="space-y-2">
      <Field label="Exam category" required error={error} hint={owner ? "Type a name to find or add an exam category." : "Type a name to find an active exam category."}>
        {(props) => (
          <Input {...props} value={text} required maxLength={120} disabled={action.pending} autoComplete="off"
            onChange={(e) => {
              setText(e.target.value);
              setOffset(0);
              onChange("");
              action.clear();
            }}
          />
        )}
      </Field>
      {matches.data && (
        <>
          <div className="flex flex-wrap gap-2">
            {matches.data.items.map((item) => (
              <Button key={item.id} type="button" size="sm" variant="secondary" disabled={action.pending} onClick={() => choose(item)}>
                {item.name}
              </Button>
            ))}
            {owner && !exact && name.length >= 2 && slug && (
              <Button type="button" size="sm" variant="secondary" disabled={action.pending} onClick={() => void add()}>
                Add “{name}”
              </Button>
            )}
          </div>
          <Pager page={matches.data} onOffset={setOffset} />
          {!matches.data.total && (
            <p role="status" className="text-xs text-slate-500">
              {!owner ? "No active category matches. Ask the Owner to add it." :
                name.length < 2 ? "Enter at least 2 characters." :
                !slug ? "Add this category in Catalogue to specify its URL slug." : "No matching category."}
            </p>
          )}
        </>
      )}
      <LoadProblem what="Exam categories" problem={matches.problem} onRetry={matches.reload} />
      <ProblemCallout problem={action.problem} />
    </div>
  );
}
