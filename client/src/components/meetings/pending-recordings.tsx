"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { MeetingsApi } from "@/lib/meetings/admin-api";
import { discard, listPending, onRecordings, progressOf, queueUpload, type PendingRecording } from "@/lib/meetings/course-recordings";

/** Course class recordings on this computer that are not in their course yet. */
export function PendingRecordings({ api, zone }: { api: MeetingsApi; zone: string }) {
  const [rows, setRows] = useState<PendingRecording[]>([]);
  const [, setTick] = useState(0);
  const [removal, setRemoval] = useState<PendingRecording | null>(null);
  const send = useCallback((row: PendingRecording) => queueUpload(row, api.recordingUpload(row.meetingId)), [api]);

  useEffect(() => {
    if (api.demo) return;
    let left = false;
    const load = () => void listPending().then((found) => { if (!left) { setRows(found); setTick((n) => n + 1); } });
    const off = onRecordings(load);
    // Files the browser holds itself can go on at once; ones in a folder need the button, which lets the browser ask.
    void listPending().then((found) => {
      if (left) return;
      setRows(found);
      found.filter((row) => (row.temporary || row.blob) && !progressOf(row.id)).forEach(send);
    });
    return () => { left = true; off(); };
  }, [api, send]);

  if (!rows.length) return null;
  return (
    <Card className="space-y-2">
      <CardTitle>Recordings to add to courses</CardTitle>
      <ul className="divide-y divide-[var(--color-border)]">
        {rows.map((row) => {
          const progress = progressOf(row.id);
          return (
            <li key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-sm">
              <div className="min-w-56 flex-1">
                <p className="font-semibold">{row.title}</p>
                <p className="text-xs text-[var(--color-text-secondary)]">{new Date(row.at).toLocaleString("en-IN", { timeZone: zone, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} · for “{row.courseTitle}”</p>
                {progress?.error ? <p role="alert" className="text-xs text-[var(--color-danger-text)]">{progress.error}</p> : null}
              </div>
              {progress?.uploading ? (
                <div className="flex min-w-48 items-center gap-2"><progress aria-label={`Uploading ${row.title}`} max={1} value={progress.done || undefined} className="h-2 flex-1" /><span role="status">{Math.round(progress.done * 100)}%</span></div>
              ) : (
                <>
                  <Button type="button" size="sm" onClick={() => send(row)}><Upload className="size-4" aria-hidden="true" />Upload</Button>
                  <Button type="button" size="sm" variant="ghost" aria-label={`Do not upload ${row.title}`} onClick={() => setRemoval(row)}><Trash2 className="size-4" aria-hidden="true" /></Button>
                </>
              )}
            </li>
          );
        })}
      </ul>
      <ConfirmDialog open={Boolean(removal)} onOpenChange={(open) => { if (!open) setRemoval(null); }} title="Do not upload" description={removal?.title ?? ""} confirmLabel="Remove"
        consequence={removal?.temporary || removal?.blob ? "This recording is deleted. Students will not get it." : "Students will not get it. The file stays in your folder."}
        onConfirm={async () => { await discard(removal!); setRemoval(null); }} />
    </Card>
  );
}
