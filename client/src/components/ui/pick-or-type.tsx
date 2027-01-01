"use client";

import React, { useState } from "react";
import { X } from "lucide-react";

const NEW = "__new__";

/**
 * A dropdown that always shows every option, with a last entry for typing one
 * that is not there yet. While typing, the box takes the dropdown's place. A
 * browser's own suggestion list hides all but the matching option once something
 * is chosen.
 */
export function PickOrType({ id, value, onChange, options, emptyLabel = "None", newLabel = "+ Type a new one", newFieldLabel, maxLength, placeholder, className }: {
  id: string; value: string; onChange: (value: string) => void; options: readonly string[];
  emptyLabel?: string; newLabel?: string; newFieldLabel: string; maxLength?: number; placeholder?: string; className: string;
}) {
  const [typing, setTyping] = useState(false);
  const known = !value || options.includes(value);
  if (typing) {
    return (
      <div className="flex gap-2">
        <input id={id} autoFocus aria-label={newFieldLabel} maxLength={maxLength} placeholder={placeholder} value={value}
          onChange={(e) => onChange(e.target.value)} className={`${className} min-w-0 flex-1`} />
        <button type="button" aria-label={`${newFieldLabel}: go back to the list`} title="Back to the list" onClick={() => { setTyping(false); onChange(""); }}
          className="inline-flex min-h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-[var(--color-border)]"><X className="size-4" aria-hidden="true" /></button>
      </div>
    );
  }
  return (
    <select id={id} className={className} value={value}
      onChange={(e) => {
        const next = e.target.value;
        setTyping(next === NEW);
        onChange(next === NEW ? "" : next);
      }}>
      <option value="">{emptyLabel}</option>
      {options.map((option) => <option key={option} value={option}>{option}</option>)}
      {!known ? <option value={value}>{value}</option> : null}
      <option value={NEW}>{newLabel}</option>
    </select>
  );
}
