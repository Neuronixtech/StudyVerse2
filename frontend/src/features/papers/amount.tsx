"use client";
import { useState } from "react";
import { Field, Input } from "@/components/ui/form";
import { points } from "./paper-model";

/** A number of marks, kept in hundredths. What is typed stays as typed until the value changes elsewhere. */
export function Amount({
  label,
  hint,
  value,
  empty = null,
  onChange,
  min = 0,
  max = 1_000_000,
  required,
  placeholder,
}: {
  label: string;
  hint?: string;
  value: number | null;
  /** The value of an empty or invalid entry. */
  empty?: number | null;
  onChange: (value: number | null) => void;
  min?: number;
  max?: number;
  required?: boolean;
  placeholder?: string;
}) {
  const show = (v: number | null) => (v == null ? "" : points(v));
  const [entry, setEntry] = useState({ text: show(value), value });
  if (entry.value !== value) setEntry({ text: show(value), value });
  return (
    <Field label={label} hint={hint} className="min-w-0">
      {(p) => (
        <Input
          {...p}
          type="number"
          inputMode="decimal"
          min={points(min)}
          max={points(max)}
          step=".01"
          required={required}
          placeholder={placeholder}
          value={entry.text}
          onChange={(e) => {
            const next =
              e.target.value === "" || !e.target.validity.valid ? empty : Number(e.target.valueAsNumber.toFixed(2).replace(".", ""));
            setEntry({ text: e.target.value, value: next });
            onChange(next);
          }}
        />
      )}
    </Field>
  );
}
