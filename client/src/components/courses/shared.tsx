"use client";

import React from "react";
import { hintClass } from "@/components/student-app/fields";
import { formatMoneyMinor } from "@/lib/format";

/** "1499.50" as paise, or null when it is not an amount. */
export function toMinor(text: string): number | null {
  const clean = text.trim().replace(/,/g, "");
  return /^\d{1,8}(\.\d{1,2})?$/.test(clean) ? Math.round(Number(clean) * 100) : null;
}
export const fromMinor = (minor: number) => (minor % 100 ? (minor / 100).toFixed(2) : String(minor / 100));
export const money = (minor: number, currency: string) => (minor ? formatMoneyMinor(minor, currency) : "Free");
export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
export type Run = (task: () => Promise<string | null>) => Promise<void>;
export const dayText = (iso: string, zone: string) => new Intl.DateTimeFormat("en-IN", { timeZone: zone, day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
export const dayTimeText = (iso: string, zone: string) => new Intl.DateTimeFormat("en-IN", { timeZone: zone, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

/** An on/off setting. Whatever belongs to it shows only while it is on. */
export function Toggle({ id, label, hint, checked, onChange, children }: {
  id: string; label: string; hint: string; checked: boolean; onChange: (checked: boolean) => void; children?: React.ReactNode;
}) {
  return (
    <div className="space-y-3 border-b border-[var(--color-border)] py-3 last:border-b-0">
      <label htmlFor={id} className="flex cursor-pointer items-center justify-between gap-4">
        <span><span className="block text-sm font-semibold">{label}</span><span id={`${id}-hint`} className={hintClass}>{hint}</span></span>
        <span className="relative inline-flex shrink-0">
          <input id={id} type="checkbox" role="switch" aria-describedby={`${id}-hint`} className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
          <span aria-hidden="true" className="h-6 w-11 rounded-full border border-[var(--color-border)] bg-[var(--color-bg-subtle)] transition-colors peer-checked:bg-[var(--color-accent)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--color-accent-text)]" />
          <span aria-hidden="true" className="absolute left-0.5 top-0.5 size-5 rounded-full bg-[var(--color-bg-surface)] shadow transition-transform peer-checked:translate-x-5 motion-reduce:transition-none" />
        </span>
      </label>
      {checked && children ? <div className="space-y-3 pl-1">{children}</div> : null}
    </div>
  );
}

/** One choice with an explanation under it. */
export function Choice({ name, label, hint, checked, onChange }: { name: string; label: string; hint: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 py-1">
      <input type="radio" name={name} className="mt-0.5 size-5 shrink-0" checked={checked} onChange={onChange} />
      <span><span className="block text-sm font-semibold">{label}</span><span className={hintClass}>{hint}</span></span>
    </label>
  );
}

export function CheckList({ legend, options, chosen, onChange, empty }: {
  legend: string; options: { id: string; name: string }[]; chosen: string[]; onChange: (ids: string[]) => void; empty: string;
}) {
  return (
    <fieldset>
      <legend className="mb-1 text-xs font-semibold">{legend}</legend>
      {!options.length ? <p className={hintClass}>{empty}</p> : (
        <div className="flex max-h-48 flex-wrap gap-x-5 overflow-y-auto">
          {options.map((option) => (
            <label key={option.id} className="flex min-h-11 items-center gap-2 text-sm sm:min-h-9">
              <input type="checkbox" className="size-5" checked={chosen.includes(option.id)} onChange={(e) => onChange(e.target.checked ? [...chosen, option.id] : chosen.filter((id) => id !== option.id))} />
              {option.name}
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}
