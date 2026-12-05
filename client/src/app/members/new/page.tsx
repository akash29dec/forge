"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";

export default function NewMemberPage() {
  const router = useRouter();
  const demo = isDemoMode();
  const { createMember } = useDemoStore();
  const { user, apiFetch } = useSession();

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState("");
  const [allowDuplicatePhone, setAllowDuplicatePhone] = useState(false);
  const [duplicatePhoneReason, setDuplicatePhoneReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (demo) {
      if (!firstName.trim() || !lastName.trim()) {
        setError("First and last name cannot be blank.");
        return;
      }
      const res = createMember({
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        phone: phone.trim() || null,
        email: email.trim() || null,
        notes: notes.trim() || null,
      });
      if (!res.ok || !res.data) {
        setError(res.error ?? "Failed to create member.");
        return;
      }
      router.push(`/members/${res.data.id}`);
      return;
    }

    if (!firstName.trim() || !lastName.trim()) {
      setError("First and last name cannot be blank.");
      return;
    }

    setSubmitting(true);
    try {
      const { data } = await apiFetch<{ id: string }>("/api/v1/members", {
        method: "POST",
        body: {
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          phone: phone.trim() || null,
          email: email.trim() || null,
          notes: notes.trim() || null,
          legacyReference: null,
          allowDuplicatePhone,
          duplicatePhoneReason: allowDuplicatePhone ? duplicatePhoneReason.trim() : null,
        },
      });
      router.push(`/members/${data.id}`);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create member.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Add member" subtitle="Create a member profile for your active branch" backHref="/members" backLabel="Members" />
      <div className="grid gap-5 xl:grid-cols-12">
        <Card className="xl:col-span-8">
          <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="first-name" className="mb-1 block text-sm font-medium">
                First name (required)
              </label>
              <input
                id="first-name"
                required
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="last-name" className="mb-1 block text-sm font-medium">
                Last name (required)
              </label>
              <input
                id="last-name"
                required
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
          </div>

          <div>
            <label htmlFor="phone" className="mb-1 block text-sm font-medium">
              Phone (E.164 or local with branch default country code)
            </label>
            <input
              id="phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+919000000099"
              className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="email" className="mb-1 block text-sm font-medium">
              Email
            </label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="notes" className="mb-1 block text-sm font-medium">
              Notes
            </label>
            <textarea
              id="notes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-md border border-[var(--color-border)] p-3 text-sm"
            />
          </div>

          {!demo && user?.role === "owner" ? (
            <div className="space-y-2 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs">
              <label className="inline-flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={allowDuplicatePhone}
                  onChange={(e) => setAllowDuplicatePhone(e.target.checked)}
                />
                <span>Owner override: allow duplicate branch phone number</span>
              </label>
              {allowDuplicatePhone ? (
                <input
                  aria-label="Duplicate phone override reason"
                  required
                  placeholder="Required reason (e.g. family shared number)..."
                  value={duplicatePhoneReason}
                  onChange={(e) => setDuplicatePhoneReason(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
                />
              ) : null}
            </div>
          ) : null}

          {error ? (
            <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-2.5 text-xs font-medium text-[var(--color-danger-text)]">
              {error}
            </p>
          ) : null}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" allowOffline onClick={() => router.push("/members")}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Creating..." : "Create member"}
            </Button>
          </div>
        </form>
      </Card>

      <div className="space-y-4 xl:col-span-4">
        <Card className="space-y-2.5 text-xs text-[var(--color-text-secondary)]">
          <CardTitle className="text-sm">Member Record Guidelines</CardTitle>
          <ul className="list-disc space-y-1.5 pl-4">
            <li>A unique branch member code is generated automatically on save.</li>
            <li>Phone numbers cannot repeat within a branch unless an Owner enters an override reason.</li>
            <li>Need to assign a plan and open invoice right away?{" "}
              <Link href="/enroll" className="font-semibold text-[var(--color-accent-text)] hover:underline">
                Use Enroll Member →
              </Link>
            </li>
          </ul>
        </Card>
      </div>
    </div>
    </div>
  );
}
