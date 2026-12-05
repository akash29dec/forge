"use client";

import React, { useEffect, useState } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";

interface SettingsPayload {
  branch: {
    id: string;
    name: string;
    timeZone: string;
    currency: string;
    defaultCountryCode: string;
    financialYearStartMonth: number;
    version: number;
  };
  policiesJson: string;
  integrations: { name: string; status: string }[];
}

export default function SettingsPage() {
  const demo = isDemoMode();
  const { user, authenticated, apiFetch } = useSession();
  const [data, setData] = useState<SettingsPayload | null>(null);
  const [name, setName] = useState("");
  const [timeZone, setTimeZone] = useState("");
  const [defaultCountryCode, setDefaultCountryCode] = useState("");
  const [policiesJson, setPoliciesJson] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void apiFetch<SettingsPayload>("/api/v1/settings")
      .then(({ data: res }) => {
        if (!active) return;
        setData(res);
        setName(res.branch.name);
        setTimeZone(res.branch.timeZone);
        setDefaultCountryCode(res.branch.defaultCountryCode);
        setPoliciesJson(res.policiesJson);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load settings.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    setError(null);
    setSaved(null);
    try {
      await apiFetch("/api/v1/settings", {
        method: "PATCH",
        ifMatch: data.branch.version,
        body: {
          name: name.trim(),
          timeZone: timeZone.trim(),
          defaultCountryCode: defaultCountryCode.trim(),
          policiesJson,
        },
      });
      const { data: refreshed } = await apiFetch<SettingsPayload>("/api/v1/settings");
      setData(refreshed);
      setSaved("Settings saved cleanly. Historical attendance dates remain unchanged.");
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to save settings.");
    }
  };

  if (demo) {
    return (
      <Card>
        <CardTitle>Settings (Demo)</CardTitle>
        <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
          All integrations in MVP are disconnected by default (`Not connected`). Server-side settings editing requires Server Mode.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Branch Settings & Policies" subtitle="Configure gym timezone, country calling defaults, and view integrations" />

      {error ? <p role="alert" className="rounded-md bg-[#FEF2F2] p-3 text-sm text-[#B91C1C]">{error}</p> : null}
      {saved ? <p role="status" className="rounded-md bg-[#ECFDF5] p-3 text-sm text-[#047857]">{saved}</p> : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardTitle className="mb-3">Branch configuration</CardTitle>
          <form onSubmit={handleSave} className="space-y-3">
            <div>
              <label htmlFor="set-name" className="mb-1 block text-xs font-medium">
                Branch name
              </label>
              <input
                id="set-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={user?.role !== "owner"}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="set-tz" className="mb-1 block text-xs font-medium">
                IANA time zone
              </label>
              <input
                id="set-tz"
                value={timeZone}
                onChange={(e) => setTimeZone(e.target.value)}
                disabled={user?.role !== "owner"}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="set-cc" className="mb-1 block text-xs font-medium">
                Default country code
              </label>
              <input
                id="set-cc"
                value={defaultCountryCode}
                onChange={(e) => setDefaultCountryCode(e.target.value)}
                disabled={user?.role !== "owner"}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <details className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3">
              <summary className="cursor-pointer text-xs font-semibold text-[var(--color-text-primary)]">
                Advanced branch policy rules (JSON)
              </summary>
              <div className="mt-3">
                <label htmlFor="set-pol" className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]">
                  Policy rules configuration
                </label>
                <textarea
                  id="set-pol"
                  rows={4}
                  value={policiesJson}
                  onChange={(e) => setPoliciesJson(e.target.value)}
                  disabled={user?.role !== "owner"}
                  className="w-full rounded-lg border border-[var(--color-border)] px-3 py-2 font-mono text-xs"
                />
              </div>
            </details>
            {user?.role === "owner" ? (
              <Button type="submit">Save settings</Button>
            ) : (
              <p className="text-xs text-[var(--color-text-secondary)]">Only Owners can modify branch settings.</p>
            )}
          </form>
        </Card>

        <Card>
          <CardTitle className="mb-3">External Integrations</CardTitle>
          <p className="mb-4 text-xs text-[var(--color-text-secondary)]">
            External payment, messaging, biometric, and accounting connectors remain disconnected by default through M4.
          </p>
          <ul className="space-y-3">
            {(data?.integrations ?? []).map((item) => (
              <li
                key={item.name}
                className="flex items-center justify-between rounded-md border border-[var(--color-border)] p-3 text-sm"
              >
                <span className="font-medium">{item.name}</span>
                <StatusBadge tone="neutral" label={item.status} />
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
