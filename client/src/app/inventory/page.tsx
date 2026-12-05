"use client";

import React, { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import { formatMoneyMinor } from "@/lib/format";

interface InventoryRow {
  id: string;
  name: string;
  category: string;
  unit: string;
  reorderThreshold: number;
  supplier: string;
  unitCostMinor: number;
  currency: string;
  onHand: number;
  status: "ok" | "low" | "out";
}

export default function InventoryPage() {
  const demo = isDemoMode();
  const { user, authenticated, apiFetch } = useSession();
  const [items, setItems] = useState<InventoryRow[]>([]);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Gear");
  const [unit, setUnit] = useState("pcs");
  const [threshold, setThreshold] = useState(5);
  const [supplier, setSupplier] = useState("");
  const [unitCostMajor, setUnitCostMajor] = useState("250");

  const [selectedId, setSelectedId] = useState<string>("");
  const [delta, setDelta] = useState(5);
  const [reason, setReason] = useState("received");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (demo || !authenticated) return;
    try {
      const { data } = await apiFetch<{ items: InventoryRow[] }>("/api/v1/inventory");
      setItems(data.items);
      if (data.items[0] && !selectedId) setSelectedId(data.items[0].id);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load inventory.");
    }
  }, [apiFetch, authenticated, demo, selectedId]);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void apiFetch<{ items: InventoryRow[] }>("/api/v1/inventory")
      .then(({ data }) => {
        if (!active) return;
        setItems(data.items);
        if (data.items[0]) setSelectedId((prev) => prev || data.items[0]!.id);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load inventory.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo]);

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiFetch("/api/v1/inventory", {
        method: "POST",
        body: {
          name: name.trim(),
          category: category.trim(),
          unit: unit.trim(),
          reorderThreshold: threshold,
          supplier: supplier.trim(),
          unitCostMinor: Math.round(Number(unitCostMajor) * 100),
        },
      });
      setName("");
      setSupplier("");
      setFeedback("Inventory item created.");
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create item.");
    }
  };

  const handleMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId) return;
    setError(null);
    setFeedback(null);
    try {
      const { data } = await apiFetch<{ onHand: number; status: string }>(`/api/v1/inventory/${selectedId}/movements`, {
        method: "POST",
        body: { delta, reason, note: note.trim() || null },
      });
      setNote("");
      setFeedback(`Stock movement recorded (on hand: ${data.onHand}, status: ${data.status}).`);
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to record stock movement.");
    }
  };

  if (demo) {
    return (
      <Card>
        <CardTitle>Inventory (Demo)</CardTitle>
        <p className="mt-2 text-sm text-[var(--color-text-secondary)]">Row-locked stock movements run in server mode.</p>
      </Card>
    );
  }

  const canManage = user?.role === "owner" || user?.role === "manager";

  return (
    <div className="space-y-6">
      <PageHeader title="Inventory" subtitle="Append-only stock movements with row-locked non-negative balance" />

      {error ? <p role="alert" className="rounded-md bg-[#FEF2F2] p-3 text-sm text-[#B91C1C]">{error}</p> : null}
      {feedback ? <p role="status" className="rounded-md bg-[#ECFDF5] p-3 text-sm text-[#047857]">{feedback}</p> : null}

      {canManage ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardTitle className="mb-3">Add inventory item</CardTitle>
            <form onSubmit={handleCreateItem} className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="inv-name" className="mb-1 block text-xs font-medium">
                  Item name (required)
                </label>
                <input
                  id="inv-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="inv-cat" className="mb-1 block text-xs font-medium">
                  Category
                </label>
                <input
                  id="inv-cat"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="inv-unit" className="mb-1 block text-xs font-medium">
                  Unit
                </label>
                <input
                  id="inv-unit"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="inv-thr" className="mb-1 block text-xs font-medium">
                  Reorder threshold
                </label>
                <input
                  id="inv-thr"
                  type="number"
                  min={0}
                  value={threshold}
                  onChange={(e) => setThreshold(Number(e.target.value))}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="inv-cost" className="mb-1 block text-xs font-medium">
                  Unit cost
                </label>
                <input
                  id="inv-cost"
                  type="number"
                  min="0"
                  step="0.01"
                  value={unitCostMajor}
                  onChange={(e) => setUnitCostMajor(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="inv-sup" className="mb-1 block text-xs font-medium">
                  Supplier
                </label>
                <input
                  id="inv-sup"
                  value={supplier}
                  onChange={(e) => setSupplier(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <Button type="submit">Create item</Button>
              </div>
            </form>
          </Card>

          <Card>
            <CardTitle className="mb-3">Record stock movement</CardTitle>
            <form onSubmit={handleMovement} className="space-y-3">
              <div>
                <label htmlFor="mov-item" className="mb-1 block text-xs font-medium">
                  Item
                </label>
                <select
                  id="mov-item"
                  value={selectedId}
                  onChange={(e) => setSelectedId(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                >
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} ({i.onHand} {i.unit})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="mov-delta" className="mb-1 block text-xs font-medium">
                    Delta (+ receive / - issue)
                  </label>
                  <input
                    id="mov-delta"
                    type="number"
                    required
                    value={delta}
                    onChange={(e) => setDelta(Number(e.target.value))}
                    className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="mov-reason" className="mb-1 block text-xs font-medium">
                    Reason
                  </label>
                  <select
                    id="mov-reason"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                  >
                    <option value="received">Received</option>
                    <option value="issued">Issued</option>
                    <option value="damaged">Damaged</option>
                    <option value="count_adjustment">Count adjustment</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="mov-note" className="mb-1 block text-xs font-medium">
                  Note
                </label>
                <input
                  id="mov-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <Button type="submit" disabled={!selectedId}>
                Record movement
              </Button>
            </form>
          </Card>
        </div>
      ) : null}

      <Card>
        <CardTitle className="mb-3">Stock Items</CardTitle>
        {items.length === 0 ? (
          <p className="text-sm text-[var(--color-text-secondary)]">No inventory items created.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                  <th className="py-2 pr-3">Item</th>
                  <th className="py-2 pr-3">On Hand</th>
                  <th className="py-2 pr-3">Reorder At</th>
                  <th className="py-2 pr-3">Unit Cost</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.id} className="border-b border-[var(--color-border)]">
                    <td className="py-2.5 pr-3">
                      <p className="font-medium">{i.name}</p>
                      <p className="text-xs text-[var(--color-text-secondary)]">{i.category}</p>
                    </td>
                    <td className="tabular-nums py-2.5 pr-3 font-semibold">
                      {i.onHand} {i.unit}
                    </td>
                    <td className="tabular-nums py-2.5 pr-3">{i.reorderThreshold}</td>
                    <td className="tabular-nums py-2.5 pr-3">{formatMoneyMinor(i.unitCostMinor, i.currency)}</td>
                    <td className="py-2.5">
                      <StatusBadge
                        tone={i.status === "ok" ? "active" : i.status === "low" ? "warning" : "danger"}
                        label={i.status.toUpperCase()}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

