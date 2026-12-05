"use client";

import React, { useEffect, useState } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";

interface AuditRow {
  id: string;
  occurredAt: string;
  actorUserId: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  metadataJson: string;
}

function renderMetadataEntries(raw: string) {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed as Record<string, unknown>);
      if (entries.length === 0) return <span className="text-[var(--color-text-secondary)]">—</span>;
      return (
        <div className="flex flex-wrap gap-1.5">
          {entries.map(([k, v]) => (
            <span
              key={k}
              className="rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--color-text-secondary)]"
            >
              <span className="font-medium text-[var(--color-text-primary)]">{k}:</span> {String(v ?? "—")}
            </span>
          ))}
        </div>
      );
    }
  } catch {
    // fallback below
  }
  return <span className="font-mono text-xs text-[var(--color-text-secondary)]">{raw || "—"}</span>;
}

export default function AuditPage() {
  const demo = isDemoMode();
  const { authenticated, apiFetch } = useSession();
  const [items, setItems] = useState<AuditRow[]>([]);
  const [entityFilter, setEntityFilter] = useState("");
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async (cursor?: string | null) => {
    try {
      const qs = new URLSearchParams();
      if (entityFilter.trim()) qs.set("entity", entityFilter.trim());
      if (cursor) qs.set("cursor", cursor);
      const { data } = await apiFetch<{ items: AuditRow[]; nextCursor: string | null }>(`/api/v1/audit?${qs.toString()}`);
      setItems((prev) => (cursor ? [...prev, ...data.items] : data.items));
      setNextCursor(data.nextCursor);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load audit log.");
    }
  };

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    const qs = new URLSearchParams();
    if (entityFilter.trim()) qs.set("entity", entityFilter.trim());
    void apiFetch<{ items: AuditRow[]; nextCursor: string | null }>(`/api/v1/audit?${qs.toString()}`)
      .then(({ data }) => {
        if (!active) return;
        setItems(data.items);
        setNextCursor(data.nextCursor);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Audit log requires Owner role.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo, entityFilter]);

  if (demo) {
    return (
      <Card>
        <CardTitle>Audit Log (Demo)</CardTitle>
        <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
          Append-only PostgreSQL audit logging is active in server mode.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Immutable Audit Log" subtitle="Metadata-only operational audit events (zero PII/health data)" />

      {error ? <p role="alert" className="rounded-md bg-[#FEF2F2] p-3 text-sm text-[#B91C1C]">{error}</p> : null}

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs font-medium">
            Entity filter:
            <select
              value={entityFilter}
              onChange={(e) => setEntityFilter(e.target.value)}
              className="ml-2 min-h-11 rounded-md border border-[var(--color-border)] px-3 py-1.5 text-sm"
            >
              <option value="">All entities</option>
              <option value="branch">branch</option>
              <option value="user">user</option>
              <option value="member">member</option>
              <option value="membership">membership</option>
              <option value="payment">payment</option>
              <option value="refund">refund</option>
              <option value="invoice">invoice</option>
              <option value="attendance">attendance</option>
              <option value="booking">booking</option>
            </select>
          </label>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                <th className="py-2 pr-3">Occurred</th>
                <th className="py-2 pr-3">Actor Role</th>
                <th className="py-2 pr-3">Action</th>
                <th className="py-2 pr-3">Entity</th>
                <th className="py-2">Metadata</th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <tr key={row.id} className="border-b border-[var(--color-border)]">
                  <td className="py-2 pr-3 font-mono text-xs">{row.occurredAt.slice(0, 19).replace("T", " ")}</td>
                  <td className="py-2 pr-3 capitalize">{row.actorRole}</td>
                  <td className="py-2 pr-3 font-mono text-xs">{row.action}</td>
                  <td className="py-2 pr-3">
                    {row.entityType}:{row.entityId.slice(0, 10)}
                  </td>
                  <td className="py-2">{renderMetadataEntries(row.metadataJson)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {nextCursor ? (
          <Button type="button" variant="secondary" allowOffline onClick={() => void load(nextCursor)}>
            Load more
          </Button>
        ) : null}
      </Card>
    </div>
  );
}
