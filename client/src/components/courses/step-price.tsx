"use client";

import React, { useState } from "react";
import { ArrowLeft, ChevronDown, ChevronUp, Plus, Trash2 } from "lucide-react";
import { Field, hintClass, inputClass, labelClass } from "@/components/student-app/fields";
import { Button } from "@/components/ui/button";
import type { CourseInput, FullCourse } from "@/lib/courses/admin-api";
import {
  charges, DELIVERY_DAYS, MAX_PLANS, PRICE_MODES, readOptions, VALIDITY_UNITS, validityText,
  type CourseOptions, type PriceMode, type ValidityUnit,
} from "@/lib/courses/terms";
import { Choice, fromMinor, money, toMinor, Toggle } from "./shared";

interface Row { id?: string; count: string; unit: ValidityUnit; price: string; discount: string }
const emptyRow = (): Row => ({ count: "", unit: "month", price: "", discount: "" });
const amounts = (row: Row) => {
  const price = toMinor(row.price);
  const discount = row.discount.trim() ? toMinor(row.discount) : 0;
  return price === null || discount === null || discount > price ? null : { priceMinor: price, discountMinor: discount };
};

/** Step 2: how long the course lasts, what it costs and how it behaves. */
export function PriceStep({ course, busy, onBack, onError, onSave }: {
  course: FullCourse; busy: boolean; onBack: () => void; onError: (message: string) => void; onSave: (input: Partial<CourseInput>) => void;
}) {
  const [advanced, setAdvanced] = useState(false);
  const [mode, setMode] = useState<PriceMode>(course.priceMode);
  const [rows, setRows] = useState<Row[]>(() => course.plans.map((p) => ({
    id: p.id, count: p.count ? String(p.count) : "", unit: p.unit ?? "month",
    // A course that was only just created has no price yet.
    price: p.priceMinor || course.status === "published" ? fromMinor(p.priceMinor) : "", discount: p.discountMinor ? fromMinor(p.discountMinor) : "",
  })));
  const [expiresOn, setExpiresOn] = useState(course.expiresOn ?? "");
  const [options, setOptions] = useState<CourseOptions>(() => {
    const saved = readOptions(course.options);
    // A charge of nothing reads as switched off.
    return saved.handling.percent ? saved : { ...saved, handling: { academyPays: true, percent: 0 } };
  });
  const [featured, setFeatured] = useState(course.featured);
  const [isNew, setIsNew] = useState(course.isNew);
  const [deliveryChosen, setDeliveryChosen] = useState(options.shipping.on);
  const [customDays, setCustomDays] = useState(!(DELIVERY_DAYS as readonly number[]).includes(options.shipping.days));
  const [viewTime, setViewTime] = useState(() => {
    const minutes = options.restrict.maxMinutes;
    return minutes ? `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}` : "";
  });
  const set = <K extends keyof CourseOptions>(key: K, value: CourseOptions[K]) => setOptions((o) => ({ ...o, [key]: value }));
  const timed = mode === "single" || mode === "multiple";
  const shown = mode === "multiple" ? rows : rows.slice(0, 1);
  const change = (index: number, patch: Partial<Row>) => setRows(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  const percentField = (id: string, label: string, value: number, max: number, onChange: (v: number) => void) => (
    <Field id={id} label={label}><input id={id} type="number" min={0} max={max} step="0.01" value={value} onChange={(e) => onChange(Math.min(max, Math.max(0, Number(e.target.value) || 0)))} className={`${inputClass} max-w-40`} /></Field>
  );

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const plans = [];
    for (const row of shown) {
      const money = amounts(row);
      if (!money) return onError("Enter each price as an amount, such as 1499, and a discount no bigger than the price. 0 makes it free.");
      const count = Number(row.count);
      if (timed && (!Number.isInteger(count) || count < 1)) return onError("Enter how long the course lasts.");
      plans.push({ id: row.id, count: timed ? count : null, unit: timed ? row.unit : null, ...money });
    }
    if (mode === "expiry" && !expiresOn) return onError("Choose the date the course expires.");
    const [hours, minutes] = viewTime.split(":").map(Number);
    const maxMinutes = viewTime ? (hours ?? 0) * 60 + (minutes ?? 0) : 0;
    onSave({
      priceMode: mode, plans: plans as CourseInput["plans"], expiresOn: mode === "expiry" ? expiresOn : null, featured, isNew,
      options: { ...options, restrict: { ...options.restrict, maxMinutes: maxMinutes || null } },
    });
  };

  return (
    <form className="space-y-5" onSubmit={submit}>
      <div className="max-w-md">
        <label htmlFor="price-mode" className={labelClass}>Course duration type</label>
        <select id="price-mode" className={inputClass} value={mode} onChange={(e) => setMode(e.target.value as PriceMode)}>
          {PRICE_MODES.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
        </select>
        <p className={hintClass}>{PRICE_MODES.find((m) => m.key === mode)!.hint}</p>
      </div>

      {mode === "expiry" ? (
        <Field id="expires-on" label="Course expiry date"><input id="expires-on" type="date" required value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} className={`${inputClass} max-w-60`} /></Field>
      ) : null}

      {shown.map((row, index) => {
        const values = amounts(row);
        const effective = values ? values.priceMinor - values.discountMinor : null;
        const pays = effective === null ? null : charges(effective, null, options).totalMinor;
        const key = `plan-${index}`;
        return (
          <fieldset key={row.id ?? index} className={mode === "multiple" ? "space-y-3 rounded-lg border border-[var(--color-border)] p-3" : "space-y-3"}>
            {mode === "multiple" ? (
              <legend className="px-1 text-sm font-semibold">Plan {index + 1}{row.count ? `: ${validityText({ count: Number(row.count), unit: row.unit })}` : ""}</legend>
            ) : <legend className="sr-only">Price</legend>}
            {timed ? (
              <div className="flex max-w-md items-end gap-2">
                <div className="flex-1"><label htmlFor={`${key}-count`} className={labelClass}>Validity</label>
                  <input id={`${key}-count`} type="number" inputMode="numeric" min={1} max={VALIDITY_UNITS.find((u) => u.key === row.unit)!.max} required value={row.count} onChange={(e) => change(index, { count: e.target.value })} className={inputClass} /></div>
                <div className="w-36 shrink-0">
                  <select aria-label="Days, months or years" value={row.unit} onChange={(e) => change(index, { unit: e.target.value as ValidityUnit })} className={inputClass}>
                    {VALIDITY_UNITS.map((u) => <option key={u.key} value={u.key}>{u.label}</option>)}
                  </select>
                </div>
              </div>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-3">
              <Field id={`${key}-price`} label={`Price (${course.currency})`}><input id={`${key}-price`} required inputMode="decimal" value={row.price} onChange={(e) => change(index, { price: e.target.value })} className={inputClass} /></Field>
              <Field id={`${key}-discount`} label={`Discount (${course.currency})`}><input id={`${key}-discount`} inputMode="decimal" value={row.discount} onChange={(e) => change(index, { discount: e.target.value })} className={inputClass} /></Field>
              <Field id={`${key}-effective`} label="Effective price"><input id={`${key}-effective`} readOnly tabIndex={-1} value={effective === null ? "" : money(effective, course.currency)} className={`${inputClass} bg-[var(--color-bg-subtle)]`} /></Field>
            </div>
            {pays !== null && pays !== effective ? <p className={hintClass}>With tax and charges the student pays {money(pays, course.currency)}.</p> : null}
            {mode === "multiple" && rows.length > 1 ? <Button type="button" size="sm" variant="ghost" onClick={() => setRows(rows.filter((_, i) => i !== index))}><Trash2 className="size-4" aria-hidden="true" />Delete this plan</Button> : null}
          </fieldset>
        );
      })}
      {mode === "multiple" && rows.length < MAX_PLANS ? <Button type="button" variant="secondary" onClick={() => setRows([...rows, emptyRow()])}><Plus className="size-4" aria-hidden="true" />Add another plan</Button> : null}

      <div className="rounded-xl border border-[var(--color-border)] px-4 py-2">
        <Toggle id="chat" label="Group chat" hint="Everyone who buys this course joins its chat group by themselves, new students and old. Switch OFF for no group." checked={options.chat} onChange={(on) => set("chat", on)} />
      </div>

      <Button type="button" variant="secondary" aria-expanded={advanced} aria-controls="advanced-settings" onClick={() => setAdvanced((now) => !now)}>
        {advanced ? <ChevronUp className="size-4" aria-hidden="true" /> : <ChevronDown className="size-4" aria-hidden="true" />}{advanced ? "Hide advanced settings" : "Show advanced settings"}
      </Button>

      {advanced ? <section id="advanced-settings" aria-labelledby="advanced" className="rounded-xl border border-[var(--color-border)] px-4 py-2">
        <h3 id="advanced" className="py-2 text-sm font-bold">Advanced settings</h3>
        <Toggle id="handling" label="Internet handling charges" hint="Switch ON to add the payment gateway's charge to what the student pays. When off, you pay it." checked={!options.handling.academyPays}
          onChange={(on) => set("handling", { ...options.handling, academyPays: !on })}>
          {percentField("handling-percent", "Charge added to what the student pays (%)", options.handling.percent, 10, (percent) => set("handling", { ...options.handling, percent }))}
          <p className={hintClass}>Enter what your payment gateway takes from you. 0 adds nothing.</p>
        </Toggle>
        <Toggle id="tax" label="Tax details" hint="Switch ON to include taxes in this course." checked={options.tax.on} onChange={(on) => set("tax", { ...options.tax, on })}>
          {percentField("tax-percent", "Tax (%)", options.tax.percent, 50, (percent) => set("tax", { ...options.tax, percent }))}
          <Choice name="tax-kind" label="Add the tax on top of the price" hint="The student pays the price plus tax." checked={!options.tax.inclusive} onChange={() => set("tax", { ...options.tax, inclusive: false })} />
          <Choice name="tax-kind" label="The price already includes the tax" hint="The student pays the price; the invoice says how much of it is tax." checked={options.tax.inclusive} onChange={() => set("tax", { ...options.tax, inclusive: true })} />
        </Toggle>
        <Toggle id="shipping" label="Course has offline material for shipment" hint="Switch ON to collect students' address and send them physical course material." checked={options.shipping.on}
          onChange={(on) => set("shipping", { ...options.shipping, on })}>
          <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="size-5" checked={deliveryChosen} onChange={(e) => setDeliveryChosen(e.target.checked)} />Set tentative delivery days</label>
          {deliveryChosen ? (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
              {DELIVERY_DAYS.map((days) => (
                <label key={days} className="flex min-h-11 items-center gap-2 text-sm"><input type="radio" name="delivery" className="size-5" checked={!customDays && options.shipping.days === days}
                  onChange={() => { setCustomDays(false); set("shipping", { ...options.shipping, days }); }} />Within {days} days</label>
              ))}
              <label className="flex min-h-11 items-center gap-2 text-sm"><input type="radio" name="delivery" className="size-5" checked={customDays} onChange={() => setCustomDays(true)} />Custom</label>
              {customDays ? <div className="w-28"><input aria-label="Delivery days" type="number" min={1} max={90} value={options.shipping.days} onChange={(e) => set("shipping", { ...options.shipping, days: Number(e.target.value) || 1 })} className={inputClass} /></div> : null}
            </div>
          ) : null}
        </Toggle>
        <Toggle id="offline" label="Offline download of videos" hint="Switch ON, if you want your students to be able to access the videos offline on mobile app." checked={options.offlineVideos} onChange={(on) => set("offlineVideos", on)} />
        <Toggle id="pdf-app" label="PDF download permissions in app" hint="Switch ON, in case you want to allow PDF file to be downloaded from app. When off, students can only read PDFs." checked={options.pdfApp !== "view"}
          onChange={(on) => set("pdfApp", on ? "app" : "view")}>
          <Choice name="pdf-app" label="Allow PDF download in device" hint="Students download and save PDF files in the mobile app. The files are saved in the internal storage of their phone, from where they can share them."
            checked={options.pdfApp === "device"} onChange={() => set("pdfApp", "device")} />
          <Choice name="pdf-app" label="Allow PDF download within app" hint="Students download PDF files only inside the app. They find them under Downloads in the app's side menu."
            checked={options.pdfApp === "app"} onChange={() => set("pdfApp", "app")} />
        </Toggle>
        <Toggle id="pdf-web" label="PDF permissions on web" hint="Switch ON, in case you want to allow PDF file to be accessed from web." checked={options.pdfWeb !== "off"} onChange={(on) => set("pdfWeb", on ? "view" : "off")}>
          <Choice name="pdf-web" label="PDF view access" hint="Security on the web: students read the PDF but are not given a download." checked={options.pdfWeb === "view"} onChange={() => set("pdfWeb", "view")} />
          <Choice name="pdf-web" label="PDF download access" hint="Students download and save PDF files from the web, and can share them." checked={options.pdfWeb === "download"} onChange={() => set("pdfWeb", "download")} />
        </Toggle>
        <Toggle id="live" label="Live classes" hint="Switch on if this course will have live classes." checked={options.live} onChange={(on) => set("live", on)} />
        <Toggle id="featured" label="Mark as featured" hint="Switch ON, in case you want to feature this course on the student home screen." checked={featured} onChange={setFeatured} />
        <Toggle id="is-new" label="Mark as new" hint="Toggle ON, if this course will have a NEW tag." checked={isNew} onChange={setIsNew} />
        <Toggle id="web-videos" label="Videos on web" hint="Switch ON, in case you want to allow the videos of this course to be viewed on web as well. iPhone students use the web app, so keep this on for them." checked={options.webVideos} onChange={(on) => set("webVideos", on)} />
        <Toggle id="restrict" label="Add restrictions to videos" hint="Switch ON, in case you want to add restrictions to the videos of this course." checked={options.restrict.on} onChange={(on) => set("restrict", { ...options.restrict, on })}>
          <Field id="max-views" label="Set maximum number of views (each video)"><input id="max-views" type="number" min={1} max={1000} value={options.restrict.maxViews ?? ""} placeholder="No limit"
            onChange={(e) => set("restrict", { ...options.restrict, maxViews: Number(e.target.value) || null })} className={`${inputClass} max-w-40`} /></Field>
          <Field id="max-time" label="Maximum watch time, hours:minutes (each video)"><input id="max-time" pattern="\d{1,3}:[0-5]\d" placeholder="00:00" value={viewTime} onChange={(e) => setViewTime(e.target.value)} className={`${inputClass} max-w-40`} /></Field>
          <p className={hintClass}>A course with limits cannot be saved for offline watching, because a saved video cannot be counted.</p>
        </Toggle>
      </section> : null}
      <div className="flex flex-wrap gap-3">
        <Button type="button" variant="ghost" disabled={busy} onClick={onBack}><ArrowLeft className="size-4" aria-hidden="true" />Back</Button>
        <Button type="submit" loading={busy}>Save and continue</Button>
      </div>
    </form>
  );
}
