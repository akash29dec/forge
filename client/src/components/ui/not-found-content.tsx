import React from "react";
import Link from "next/link";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";

export function NotFoundContent() {
  return (
    <div className="mx-auto max-w-lg">
      <PageHeader title="Page not found" backHref="/overview" backLabel="Overview" />
      <Card>
        <div className="mb-3 flex items-center justify-between">
          <CardTitle>404 — Not found</CardTitle>
          <StatusBadge tone="neutral" label="Unavailable" />
        </div>
        <p className="text-sm text-[var(--color-text-secondary)]">
          The requested page or record does not exist or is outside your active branch scope.
        </p>
        <div className="mt-4 flex gap-3">
          <Link
            href="/overview"
            className="inline-flex min-h-11 items-center rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-semibold text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hover)]"
          >
            Overview
          </Link>
          <Link
            href="/portal"
            className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-border)] px-4 py-2 text-sm font-medium hover:bg-[var(--color-bg-subtle)]"
          >
            Portal
          </Link>
        </div>
      </Card>
    </div>
  );
}
