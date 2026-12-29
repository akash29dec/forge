"use client";

import React, { useEffect, useState } from "react";
import { can } from "@/lib/access/permissions";
import { useSession } from "@/lib/auth/session-context";
import { useDanceApi } from "@/lib/dance/dance-api";

/** The app login and group chats of a student who is about to be added. */
export interface NewStudentChoices { createLogin: boolean; chatGroupIds: string[] }
export const NEW_STUDENT_CHOICES: NewStudentChoices = { createLogin: true, chatGroupIds: [] };

export function NewStudentOptions({ value, onChange }: { value: NewStudentChoices; onChange: (value: NewStudentChoices) => void }) {
  const api = useDanceApi();
  const { user, authenticated } = useSession();
  const [batches, setBatches] = useState<{ id: string; name: string }[]>([]);
  const mayList = api.demo || (authenticated && can(user, "classes.view"));

  useEffect(() => {
    if (!mayList) return;
    let active = true;
    // The student can always be added to a chat later, so a failed list is not worth an error.
    api.listBatches().then((items) => active && setBatches(items.filter((b) => b.status !== "archived")), () => undefined);
    return () => { active = false; };
  }, [api, mayList]);

  return (
    <div className="space-y-3 rounded-md border border-[var(--color-border)] p-3">
      {api.demo ? null : (
        <div>
          <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
            <input type="checkbox" className="size-5 shrink-0" aria-describedby="student-login-help" checked={value.createLogin} onChange={(e) => onChange({ ...value, createLogin: e.target.checked })} />
            Create a student app login
          </label>
          <p id="student-login-help" className="text-xs text-[var(--color-text-secondary)]">The username is the address above, and the first password is the mobile number without the country code. Both are needed.</p>
        </div>
      )}
      {batches.length ? (
        <fieldset>
          <legend className="mb-1 text-sm font-medium">Add to group chats (optional)</legend>
          <p className="mb-1 text-xs text-[var(--color-text-secondary)]">Everyone is in the whole-academy group already.</p>
          <div className="grid max-h-44 gap-x-4 overflow-y-auto sm:grid-cols-2">
            {batches.map((batch) => (
              <label key={batch.id} className="flex min-h-11 items-center gap-3 text-sm">
                <input type="checkbox" className="size-5 shrink-0" checked={value.chatGroupIds.includes(batch.id)}
                  onChange={(e) => onChange({ ...value, chatGroupIds: e.target.checked ? [...value.chatGroupIds, batch.id] : value.chatGroupIds.filter((x) => x !== batch.id) })} />
                {batch.name}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
    </div>
  );
}

/** Says on the student's profile what happened to their login. */
export function rememberLoginResult(memberId: string, result: { status: string; reason?: string } | undefined) {
  try {
    if (result?.status === "skipped" && result.reason) window.sessionStorage.setItem(`forge.loginNote.${memberId}`, result.reason);
  } catch {
    // Private windows may refuse storage; the profile still shows that there is no login.
  }
}
