"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";

export default function SetupPage() {
  const router = useRouter();
  const demo = isDemoMode();
  const { apiFetch } = useSession();

  const [initialized, setInitialized] = useState<boolean | null>(null);
  const [setupToken, setSetupToken] = useState("");
  const [branchName, setBranchName] = useState("Forge Flagship");
  const [timeZone, setTimeZone] = useState("Asia/Kolkata");
  const [currency, setCurrency] = useState("INR");
  const [defaultCountryCode, setDefaultCountryCode] = useState("+91");
  const [fyStartMonth, setFyStartMonth] = useState(4);
  const [ownerName, setOwnerName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (demo) return;
    let active = true;
    void fetch("/api/v1/setup/status", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { initialized?: boolean } | null) => {
        if (active && json) setInitialized(Boolean(json.initialized));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [demo]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch("/api/v1/setup", {
        method: "POST",
        body: {
          setupToken: setupToken.trim(),
          branch: {
            name: branchName.trim(),
            timeZone: timeZone.trim(),
            currency: currency.trim().toUpperCase(),
            defaultCountryCode: defaultCountryCode.trim(),
            financialYearStartMonth: Number(fyStartMonth),
          },
          owner: {
            displayName: ownerName.trim(),
            email: ownerEmail.trim(),
            password: ownerPassword,
          },
        },
      });
      router.push("/login");
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to complete initial setup.");
    } finally {
      setSubmitting(false);
    }
  };

  if (demo) {
    return (
      <Card>
        <CardTitle>First-run setup</CardTitle>
        <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
          Initial setup only applies in server mode (`NEXT_PUBLIC_FORGE_MODE=server`).
        </p>
      </Card>
    );
  }

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <PageHeader
        title="Initial Forge Setup"
        subtitle="Configure your gym branch, local timezone, currency, and primary Owner account"
      />

      {initialized ? (
        <Card className="space-y-3">
          <CardTitle>Forge is already initialized</CardTitle>
          <p className="text-sm text-[var(--color-text-secondary)]">
            First-run setup has already completed for this deployment.
          </p>
          <Button asChild allowOffline>
            <Link href="/login">Go to Sign in</Link>
          </Button>
        </Card>
      ) : (
        <Card>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="setup-token" className="mb-1 block text-sm font-medium">
                One-time setup token (required — printed in Forge.Api startup logs)
              </label>
              <input
                id="setup-token"
                required
                value={setupToken}
                onChange={(e) => setSetupToken(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm font-mono"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="branch-name" className="mb-1 block text-sm font-medium">
                  Branch name (required)
                </label>
                <input
                  id="branch-name"
                  required
                  value={branchName}
                  onChange={(e) => setBranchName(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="branch-tz" className="mb-1 block text-sm font-medium">
                  IANA Time zone (required)
                </label>
                <input
                  id="branch-tz"
                  required
                  value={timeZone}
                  onChange={(e) => setTimeZone(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label htmlFor="branch-currency" className="mb-1 block text-sm font-medium">
                  Currency
                </label>
                <input
                  id="branch-currency"
                  required
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="branch-cc" className="mb-1 block text-sm font-medium">
                  Default country code
                </label>
                <input
                  id="branch-cc"
                  required
                  value={defaultCountryCode}
                  onChange={(e) => setDefaultCountryCode(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="branch-fy" className="mb-1 block text-sm font-medium">
                  FY start month
                </label>
                <input
                  id="branch-fy"
                  type="number"
                  min={1}
                  max={12}
                  required
                  value={fyStartMonth}
                  onChange={(e) => setFyStartMonth(Number(e.target.value))}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="owner-name" className="mb-1 block text-sm font-medium">
                  Owner display name (required)
                </label>
                <input
                  id="owner-name"
                  required
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="owner-email" className="mb-1 block text-sm font-medium">
                  Owner email (required)
                </label>
                <input
                  id="owner-email"
                  type="email"
                  required
                  value={ownerEmail}
                  onChange={(e) => setOwnerEmail(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div>
              <label htmlFor="owner-password" className="mb-1 block text-sm font-medium">
                Owner password (minimum 12 characters, required)
              </label>
              <input
                id="owner-password"
                type="password"
                minLength={12}
                required
                value={ownerPassword}
                onChange={(e) => setOwnerPassword(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>

            {error ? (
              <p role="alert" className="rounded-md bg-[#FEF2F2] p-3 text-xs font-medium text-[#B91C1C]">
                {error}
              </p>
            ) : null}

            <Button type="submit" disabled={submitting} className="w-full">
              {submitting ? "Initializing branch..." : "Initialize Forge"}
            </Button>
          </form>
        </Card>
      )}
    </div>
  );
}
