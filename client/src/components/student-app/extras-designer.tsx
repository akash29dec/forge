"use client";

import React from "react";
import { Card, CardTitle } from "@/components/ui/card";
import { CHAT_MEDIA, UPI_ID, type AppExtras } from "@/lib/student-app/config";
import { Field, inputClass, labelClass } from "./fields";

type Part = { value: AppExtras; onChange: (value: AppExtras) => void };
const mutedClass = "text-sm text-[var(--color-text-secondary)]";

export function PayDesigner({ value, onChange }: Part) {
  const set = (patch: Partial<AppExtras["pay"]>) => onChange({ ...value, pay: { ...value.pay, ...patch } });
  const wrong = Boolean(value.pay.upiId) && !UPI_ID.test(value.pay.upiId!);
  return (
    <Card className="space-y-4">
      <CardTitle>Payments</CardTitle>
      <p className={mutedClass}>With a UPI ID, students get a button that opens their UPI app with the amount filled in. The money goes straight to that account. Record the payment in Payments &amp; Invoices when it arrives; the app can&apos;t see it by itself.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="pay-upi" label="Academy's UPI ID (optional)" hint={wrong ? "This doesn't look like a UPI ID. It should be like academy@okhdfcbank." : "Check it twice: students pay to this ID."}>
          <input id="pay-upi" autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={100} pattern="[A-Za-z0-9._\-]{2,64}@[A-Za-z][A-Za-z0-9]{1,31}" title="A UPI ID looks like academy@okhdfcbank" placeholder="academy@okhdfcbank" aria-invalid={wrong} className={`${inputClass} aria-[invalid=true]:border-[var(--color-danger)]`} value={value.pay.upiId ?? ""} onChange={(e) => set({ upiId: e.target.value.trim() || null })} />
        </Field>
        <Field id="pay-payee" label="Account name (optional)" hint="Shown to students before they pay."><input id="pay-payee" maxLength={60} className={inputClass} value={value.pay.payee ?? ""} onChange={(e) => set({ payee: e.target.value || null })} /></Field>
        <Field id="pay-note" label="Note on the Payments screen (optional)" wide><textarea id="pay-note" rows={2} maxLength={300} placeholder="Send a screenshot to the front desk after paying." className={`${inputClass} py-2`} value={value.pay.note ?? ""} onChange={(e) => set({ note: e.target.value || null })} /></Field>
      </div>
    </Card>
  );
}

export function ChatDesigner({ value, onChange, menuVisible, onMenuVisible }: Part & { menuVisible: boolean; onMenuVisible: (visible: boolean) => void }) {
  const { chat } = value;
  const set = (patch: Partial<AppExtras["chat"]>) => onChange({ ...value, chat: { ...chat, ...patch } });
  return (
    <Card className="space-y-4">
      <CardTitle>Group chat</CardTitle>
      <p className="rounded-lg bg-[var(--color-warning-bg)] p-3 text-sm text-[var(--color-warning-text)]">The chat screens are in the app with example messages. Real messages are not connected yet. Your rules are saved and will apply once they are.</p>
      <label className="flex min-h-11 items-start gap-3 text-sm font-semibold">
        <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={menuVisible} onChange={(e) => onMenuVisible(e.target.checked)} />
        <span>Show Group chat in the side menu<span className="block text-xs font-normal text-[var(--color-text-secondary)]">Until messages are connected, students see example messages, marked as examples.</span></span>
      </label>
      <label className="flex min-h-11 items-start gap-3 text-sm font-semibold">
        <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={chat.academyGroup} onChange={(e) => set({ academyGroup: e.target.checked })} />
        <span>A group for the whole academy<span className="block text-xs font-normal text-[var(--color-text-secondary)]">Every batch also has its own group.</span></span>
      </label>
      <fieldset>
        <legend className={labelClass}>Students may send</legend>
        <div className="grid gap-x-6 sm:grid-cols-2">
          {CHAT_MEDIA.map(({ key, label }) => (
            <label key={key} className="flex min-h-11 items-center gap-3 text-sm">
              <input type="checkbox" className="size-5 shrink-0" checked={chat.students[key]} onChange={(e) => set({ students: { ...chat.students, [key]: e.target.checked } })} />{label}
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-[var(--color-text-secondary)]">Staff can always send everything. With all of them off, only staff can write.</p>
      </fieldset>
    </Card>
  );
}

export function LeaveNoteDesigner({ value, onChange }: Part) {
  return (
    <Card className="space-y-3">
      <CardTitle>Leave form</CardTitle>
      <Field id="leave-note" label="Line above the form (optional)"><input id="leave-note" maxLength={300} placeholder="Please ask at least two days before." className={inputClass} value={value.leave.note ?? ""} onChange={(e) => onChange({ ...value, leave: { note: e.target.value || null } })} /></Field>
    </Card>
  );
}
