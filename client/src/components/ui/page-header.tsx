"use client";

import React from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export function PageHeader({
  title,
  subtitle,
  backHref,
  backLabel = "Back",
  actions,
}: {
  title: string;
  subtitle?: string;
  backHref?: string;
  backLabel?: string;
  actions?: React.ReactNode;
}) {
  return (
    <header className="mb-4 flex flex-wrap items-start justify-between gap-3 sm:items-end">
      <div className="min-w-[12rem] flex-1">
        {backHref ? (
          <Link
            href={backHref}
            className="mb-1 inline-flex min-h-7 items-center gap-1 text-xs font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{backLabel}</span>
          </Link>
        ) : null}
        <h1 className="font-display text-xl font-bold tracking-tight text-[var(--color-text-primary)] sm:text-[22px]">
          {title}
        </h1>
        {subtitle ? (
          <p className="mt-0.5 text-xs text-[var(--color-text-secondary)] sm:text-sm">{subtitle}</p>
        ) : null}
      </div>
      {actions ? <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
