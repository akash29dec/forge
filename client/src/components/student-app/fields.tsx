"use client";

import React, { useState } from "react";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ANIMATIONS, BACKGROUNDS, isBuiltInAnimation } from "@/lib/student-app/config";
import { readAnimation, shrinkPicture, type Audience } from "@/lib/student-app/admin-api";
import type { BatchSummary, DanceStyle } from "@/lib/dance/dance-api";

export const inputClass = "min-h-11 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-sm";
export const labelClass = "mb-1 block text-xs font-semibold";
export const hintClass = "mt-1 text-xs text-[var(--color-text-secondary)]";

export interface FieldContext {
  zone: string;
  uploadsReady: boolean;
  upload: (file: Blob) => Promise<string>;
  onError: (message: string | null) => void;
  batches: BatchSummary[];
  styles: DanceStyle[];
}

export function Field({ id, label, hint, wide, children }: { id: string; label: string; hint?: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <label htmlFor={id} className={labelClass}>{label}</label>
      {children}
      {hint ? <p className={hintClass}>{hint}</p> : null}
    </div>
  );
}

function UploadButton({ label, accept, context, prepare, onDone }: {
  label: string; accept: string; context: FieldContext; prepare: (file: File) => Promise<Blob>; onDone: (ref: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    context.onError(null);
    try {
      onDone(await context.upload(await prepare(file)));
    } catch (error) {
      context.onError(error instanceof Error ? error.message : "The file could not be uploaded.");
    } finally {
      setBusy(false);
    }
  };
  if (!context.uploadsReady) return null;
  return (
    <Button asChild variant="secondary" loading={busy}>
      <label className="cursor-pointer">
        <Upload className="size-4" aria-hidden="true" />{busy ? "Uploading…" : label}
        <input type="file" accept={accept} className="sr-only" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
    </Button>
  );
}

export function PictureField({ id, value, onChange, context }: { id: string; value: string | null; onChange: (value: string | null) => void; context: FieldContext }) {
  const uploaded = Boolean(value?.startsWith("media/"));
  return (
    <Field id={id} label="Picture (optional)" wide
      hint={context.uploadsReady ? "Photos are shrunk before uploading. Wide pictures work best." : "Paste a direct https link to a picture. Uploads can be turned on later (see docs/STUDENT_APP.md)."}>
      <div className="flex flex-wrap gap-2">
        {uploaded ? (
          <>
            <input id={id} readOnly value="Uploaded picture" className={`${inputClass} flex-1`} />
            <Button type="button" variant="secondary" onClick={() => onChange(null)}>Remove picture</Button>
          </>
        ) : (
          <input id={id} type="url" pattern="https://.*" value={value ?? ""} placeholder="https://" onChange={(e) => onChange(e.target.value.trim() || null)} className={`${inputClass} flex-1`} />
        )}
        <UploadButton label="Upload picture" accept="image/*" context={context} prepare={shrinkPicture} onDone={onChange} />
      </div>
    </Field>
  );
}

const CUSTOM = "custom";

export function AnimationField({ id, label, value, onChange, context, wide }: {
  id: string; label: string; value: string | null; onChange: (value: string | null) => void; context: FieldContext; wide?: boolean;
}) {
  const [own, setOwn] = useState(Boolean(value && !isBuiltInAnimation(value)));
  const uploaded = Boolean(value?.startsWith("media/"));
  return (
    <Field id={id} label={label} wide={wide}>
      <select id={id} className={inputClass} value={own ? CUSTOM : value ?? ""}
        onChange={(e) => { setOwn(e.target.value === CUSTOM); onChange(e.target.value === CUSTOM ? null : e.target.value || null); }}>
        <option value="">No animation</option>
        {ANIMATIONS.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
        <option value={CUSTOM}>My own Lottie file</option>
      </select>
      {own ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <input aria-label={`${label}: link`} type="text" readOnly={uploaded} value={uploaded ? "Uploaded animation" : value ?? ""} placeholder="https://lottie.host/…"
            onChange={(e) => onChange(e.target.value.trim() || null)} className={`${inputClass} flex-1`} />
          <UploadButton label="Upload .lottie" accept=".lottie,.json,application/json" context={context} prepare={readAnimation} onDone={onChange} />
        </div>
      ) : null}
    </Field>
  );
}

export function BackgroundField({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  return (
    <Field id={id} label="Background colour">
      <select id={id} className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
        {BACKGROUNDS.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}
      </select>
    </Field>
  );
}

export function AudienceField({ id, audience, audienceId, onChange, context }: {
  id: string; audience: Audience; audienceId: string | null; onChange: (value: { audience: Audience; audienceId: string | null }) => void; context: FieldContext;
}) {
  return (
    <Field id={id} label="Who sees it">
      <select id={id} className={inputClass} value={audience === "all" ? "all" : `${audience}:${audienceId}`}
        onChange={(e) => {
          const [kind, ...rest] = e.target.value.split(":");
          onChange(kind === "all" ? { audience: "all", audienceId: null } : { audience: kind as Audience, audienceId: rest.join(":") });
        }}>
        <option value="all">All students in this branch</option>
        {context.styles.length ? <optgroup label="One dance style">{context.styles.map((s) => <option key={s.id} value={`style:${s.id}`}>{s.name}</option>)}</optgroup> : null}
        {context.batches.length ? <optgroup label="One batch">{context.batches.map((b) => <option key={b.id} value={`batch:${b.id}`}>{b.name}</option>)}</optgroup> : null}
      </select>
    </Field>
  );
}
