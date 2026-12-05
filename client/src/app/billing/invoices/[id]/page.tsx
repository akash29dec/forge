"use client";

import React, { use, useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useDemoStore } from "@/demo/demo-store";
import { formatMoneyMinor } from "@/lib/format";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";

interface ServerInvoiceDetail {
  id: string;
  number: string;
  memberId: string;
  issueDate: string;
  dueDate: string;
  status: string;
  totalMinor: number;
  allocatedMinor: number;
  outstandingMinor: number;
  currency: string;
  voidReason: string | null;
  lines: { id: string; description: string; quantity: number; amountMinor: number }[];
}

function ServerInvoiceDetailView({ id }: { id: string }) {
  const { user, authenticated, apiFetch } = useSession();
  const [inv, setInv] = useState<ServerInvoiceDetail | null>(null);
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const { data } = await apiFetch<ServerInvoiceDetail>(`/api/v1/invoices/${id}`);
      setInv(data);
    } catch {
      // ignore
    }
  }, [apiFetch, id]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void apiFetch<ServerInvoiceDetail>(`/api/v1/invoices/${id}`)
      .then(({ data }) => {
        if (active) setInv(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, id]);

  if (!inv) {
    return <PageHeader title="Invoice" backHref="/billing" backLabel="Billing" />;
  }

  const canVoid = (user?.role === "owner" || user?.role === "manager") && inv.status !== "void";

  return (
    <div className="space-y-6">
      <PageHeader
        title={inv.number}
        subtitle={`Issue ${inv.issueDate} · Due ${inv.dueDate}`}
        backHref="/billing"
        backLabel="Billing"
        actions={
          <div className="flex items-center gap-2">
            <StatusBadge tone={inv.status === "paid" ? "active" : inv.status === "void" ? "neutral" : "warning"} label={inv.status} />
            {canVoid ? (
              <Button type="button" variant="danger" onClick={() => setVoidOpen(true)}>
                Void invoice
              </Button>
            ) : null}
          </div>
        }
      />

      {feedback ? (
        <p role="status" className="rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3 text-sm text-[var(--color-text-primary)]">
          {feedback}
        </p>
      ) : null}

      <Card>
        <CardTitle>Lines &amp; Totals</CardTitle>
        <ul className="mt-3 space-y-2 text-sm">
          {inv.lines.map((line) => (
            <li key={line.id} className="flex justify-between border-b border-[var(--color-border)] pb-2">
              <span>
                {line.description} × {line.quantity}
              </span>
              <span className="tabular-nums">{formatMoneyMinor(line.amountMinor, inv.currency)}</span>
            </li>
          ))}
        </ul>
        <dl className="mt-4 space-y-1 text-sm">
          <div className="flex justify-between">
            <dt>Total</dt>
            <dd className="tabular-nums font-semibold">{formatMoneyMinor(inv.totalMinor, inv.currency)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Net allocated</dt>
            <dd className="tabular-nums">{formatMoneyMinor(inv.allocatedMinor, inv.currency)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Outstanding</dt>
            <dd className="tabular-nums font-bold">{formatMoneyMinor(inv.outstandingMinor, inv.currency)}</dd>
          </div>
        </dl>
      </Card>

      <ConfirmDialog
        open={voidOpen}
        onOpenChange={setVoidOpen}
        title={`Void ${inv.number}`}
        description="Voiding is allowed only when net allocations equal zero."
        consequence={`Invoice total ${formatMoneyMinor(inv.totalMinor, inv.currency)} will be voided.`}
        confirmLabel={`Void ${inv.number}`}
        onConfirm={async () => {
          try {
            await apiFetch(`/api/v1/invoices/${inv.id}/void`, {
              method: "POST",
              body: { reason: voidReason.trim() },
            });
            setVoidOpen(false);
            setVoidReason("");
            setFeedback("Invoice voided.");
            await refresh();
          } catch (err) {
            setVoidOpen(false);
            setFeedback(err instanceof ApiProblemError ? err.message : "Void rejected.");
          }
        }}
      >
        <label htmlFor="void-reason" className="mb-1 block text-xs font-medium">
          Void reason (required)
        </label>
        <input
          id="void-reason"
          value={voidReason}
          onChange={(e) => setVoidReason(e.target.value)}
          className="min-h-11 w-full rounded border border-[var(--color-border)] px-3 text-sm"
        />
      </ConfirmDialog>
    </div>
  );
}

function DemoInvoiceDetailView({ id }: { id: string }) {
  const { state, getInvoiceAllocatedMinor, getInvoiceOutstandingMinor, voidInvoice } = useDemoStore();
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);

  const inv = state.invoices.find((i) => i.id === id);
  if (!inv) {
    return <PageHeader title="Invoice not found" backHref="/billing" backLabel="Billing" />;
  }

  const member = state.members.find((m) => m.id === inv.memberId);
  const allocated = getInvoiceAllocatedMinor(inv.id);
  const outstanding = getInvoiceOutstandingMinor(inv.id);

  return (
    <div className="space-y-6">
      <PageHeader
        title={inv.number}
        subtitle={`${member ? `${member.firstName} ${member.lastName}` : inv.memberId} · Issue ${inv.issueDate} · Due ${inv.dueDate}`}
        backHref="/billing"
        backLabel="Billing"
        actions={
          <div className="flex items-center gap-2">
            <StatusBadge tone={inv.status === "paid" ? "active" : inv.status === "void" ? "neutral" : "warning"} label={inv.status} />
            {inv.status !== "void" ? (
              <Button type="button" variant="danger" onClick={() => setVoidOpen(true)}>
                Void invoice
              </Button>
            ) : null}
          </div>
        }
      />

      {feedback ? (
        <p role="status" className="rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3 text-sm text-[var(--color-text-primary)]">
          {feedback}
        </p>
      ) : null}

      <Card>
        <CardTitle>Lines &amp; Totals</CardTitle>
        <ul className="mt-3 space-y-2 text-sm">
          {inv.lines.map((line) => (
            <li key={line.id} className="flex justify-between border-b border-[var(--color-border)] pb-2">
              <span>
                {line.description} × {line.quantity}
              </span>
              <span className="tabular-nums">{formatMoneyMinor(line.amountMinor, inv.currency)}</span>
            </li>
          ))}
        </ul>
        <dl className="mt-4 space-y-1 text-sm">
          <div className="flex justify-between">
            <dt>Total</dt>
            <dd className="tabular-nums font-semibold">{formatMoneyMinor(inv.totalMinor, inv.currency)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Net allocated</dt>
            <dd className="tabular-nums">{formatMoneyMinor(allocated, inv.currency)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Outstanding</dt>
            <dd className="tabular-nums font-bold">{formatMoneyMinor(outstanding, inv.currency)}</dd>
          </div>
        </dl>
      </Card>

      <ConfirmDialog
        open={voidOpen}
        onOpenChange={setVoidOpen}
        title={`Void ${inv.number}`}
        description="Voiding is allowed only when net allocations equal zero."
        consequence={`Invoice total ${formatMoneyMinor(inv.totalMinor, inv.currency)} will be voided.`}
        confirmLabel={`Void ${inv.number}`}
        onConfirm={() => {
          const res = voidInvoice(inv.id, voidReason);
          setFeedback(res.ok ? "Invoice voided." : res.error ?? "Void rejected.");
          setVoidOpen(false);
        }}
      >
        <label htmlFor="void-reason" className="mb-1 block text-xs font-medium">
          Void reason (required)
        </label>
        <input
          id="void-reason"
          value={voidReason}
          onChange={(e) => setVoidReason(e.target.value)}
          className="min-h-11 w-full rounded border border-[var(--color-border)] px-3 text-sm"
        />
      </ConfirmDialog>
    </div>
  );
}

export default function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return isDemoMode() ? <DemoInvoiceDetailView id={id} /> : <ServerInvoiceDetailView id={id} />;
}
