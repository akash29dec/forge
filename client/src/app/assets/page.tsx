"use client";

import React, { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";

interface AssetRow {
  id: string;
  assetTag: string;
  name: string;
  serialNumber: string | null;
  location: string;
  status: "in_service" | "out_of_service" | "retired";
  version: number;
}

interface MaintenanceRow {
  id: string;
  assetId: string;
  description: string;
  dueOn: string;
  status: "open" | "in_progress" | "done";
  assigneeUserId: string | null;
  overdue: boolean;
  version: number;
}

interface UserOption {
  id: string;
  displayName: string;
  role: string;
}

export default function AssetsPage() {
  const demo = isDemoMode();
  const { user, authenticated, apiFetch } = useSession();
  const [assets, setAssets] = useState<AssetRow[]>([]);
  const [tasks, setTasks] = useState<MaintenanceRow[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);

  const [assetTag, setAssetTag] = useState("");
  const [assetName, setAssetName] = useState("");
  const [location, setLocation] = useState("");
  const [serialNumber, setSerialNumber] = useState("");

  const [taskAssetId, setTaskAssetId] = useState("");
  const [taskDesc, setTaskDesc] = useState("");
  const [taskDueOn, setTaskDueOn] = useState(() => new Date().toISOString().slice(0, 10));
  const [taskAssignee, setTaskAssignee] = useState("");

  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const canManage = user?.role === "owner" || user?.role === "manager";

  const load = useCallback(async () => {
    if (demo || !authenticated) return;
    try {
      const [{ data: ast }, { data: mnt }] = await Promise.all([
        apiFetch<{ items: AssetRow[] }>("/api/v1/assets"),
        apiFetch<{ items: MaintenanceRow[] }>("/api/v1/maintenance"),
      ]);
      setAssets(ast.items);
      setTasks(mnt.items);
      if (ast.items[0] && !taskAssetId) setTaskAssetId(ast.items[0].id);
      if (canManage) {
        const { data: u } = await apiFetch<{ items: UserOption[] }>("/api/v1/users").catch(() => ({ data: { items: [] as UserOption[] } }));
        setUsers(u.items);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load assets.");
    }
  }, [apiFetch, authenticated, canManage, demo, taskAssetId]);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    Promise.all([
      apiFetch<{ items: AssetRow[] }>("/api/v1/assets"),
      apiFetch<{ items: MaintenanceRow[] }>("/api/v1/maintenance"),
    ])
      .then(([{ data: ast }, { data: mnt }]) => {
        if (!active) return;
        setAssets(ast.items);
        setTasks(mnt.items);
        if (ast.items[0]) setTaskAssetId((prev) => prev || ast.items[0]!.id);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load assets.");
      });
    if (canManage) {
      void apiFetch<{ items: UserOption[] }>("/api/v1/users")
        .then(({ data }) => {
          if (active) setUsers(data.items);
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, canManage, demo]);

  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiFetch("/api/v1/assets", {
        method: "POST",
        body: {
          assetTag: assetTag.trim(),
          name: assetName.trim(),
          serialNumber: serialNumber.trim() || null,
          location: location.trim(),
          purchaseDate: null,
          warrantyUntil: null,
        },
      });
      setAssetTag("");
      setAssetName("");
      setSerialNumber("");
      setLocation("");
      setFeedback("Asset registered.");
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create asset.");
    }
  };

  const handleToggleAssetStatus = async (a: AssetRow, nextStatus: AssetRow["status"]) => {
    setError(null);
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/assets/${a.id}`, {
        method: "PATCH",
        ifMatch: a.version,
        body: { name: null, location: null, status: nextStatus },
      });
      setFeedback(`Asset ${a.assetTag} updated to ${nextStatus.replaceAll("_", " ")}.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to update asset.");
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiFetch("/api/v1/maintenance", {
        method: "POST",
        body: {
          assetId: taskAssetId,
          description: taskDesc.trim(),
          dueOn: taskDueOn,
          assigneeUserId: taskAssignee || null,
        },
      });
      setTaskDesc("");
      setFeedback("Maintenance task created.");
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create maintenance task.");
    }
  };

  const handleUpdateTaskStatus = async (t: MaintenanceRow, status: MaintenanceRow["status"]) => {
    setError(null);
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/maintenance/${t.id}`, {
        method: "PATCH",
        ifMatch: t.version,
        body: { status, assigneeUserId: null },
      });
      setFeedback(`Maintenance task marked ${status.replaceAll("_", " ")}.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to update maintenance task.");
    }
  };

  if (demo) {
    return (
      <Card>
        <CardTitle>Assets & Maintenance (Demo)</CardTitle>
        <p className="mt-2 text-sm text-[var(--color-text-secondary)]">Equipment registry and maintenance tasks run in server mode.</p>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Assets & Maintenance" subtitle="Equipment tags, service state, and overdue maintenance tracking" />

      {error ? <p role="alert" className="rounded-md bg-[#FEF2F2] p-3 text-sm text-[#B91C1C]">{error}</p> : null}
      {feedback ? <p role="status" className="rounded-md bg-[#ECFDF5] p-3 text-sm text-[#047857]">{feedback}</p> : null}

      {canManage ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardTitle className="mb-3">Register asset</CardTitle>
            <form onSubmit={handleCreateAsset} className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="ast-tag" className="mb-1 block text-xs font-medium">
                  Asset tag (unique, required)
                </label>
                <input
                  id="ast-tag"
                  required
                  value={assetTag}
                  onChange={(e) => setAssetTag(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="ast-name" className="mb-1 block text-xs font-medium">
                  Name (required)
                </label>
                <input
                  id="ast-name"
                  required
                  value={assetName}
                  onChange={(e) => setAssetName(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="ast-loc" className="mb-1 block text-xs font-medium">
                  Location
                </label>
                <input
                  id="ast-loc"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="ast-sn" className="mb-1 block text-xs font-medium">
                  Serial number
                </label>
                <input
                  id="ast-sn"
                  value={serialNumber}
                  onChange={(e) => setSerialNumber(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <Button type="submit">Register asset</Button>
              </div>
            </form>
          </Card>

          <Card>
            <CardTitle className="mb-3">Schedule maintenance</CardTitle>
            <form onSubmit={handleCreateTask} className="space-y-3">
              <div>
                <label htmlFor="mnt-ast" className="mb-1 block text-xs font-medium">
                  Asset
                </label>
                <select
                  id="mnt-ast"
                  value={taskAssetId}
                  onChange={(e) => setTaskAssetId(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                >
                  {assets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.assetTag} — {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="mnt-desc" className="mb-1 block text-xs font-medium">
                  Description (required)
                </label>
                <input
                  id="mnt-desc"
                  required
                  value={taskDesc}
                  onChange={(e) => setTaskDesc(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="mnt-due" className="mb-1 block text-xs font-medium">
                    Due date
                  </label>
                  <input
                    id="mnt-due"
                    type="date"
                    required
                    value={taskDueOn}
                    onChange={(e) => setTaskDueOn(e.target.value)}
                    className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="mnt-asn" className="mb-1 block text-xs font-medium">
                    Assignee
                  </label>
                  <select
                    id="mnt-asn"
                    value={taskAssignee}
                    onChange={(e) => setTaskAssignee(e.target.value)}
                    className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                  >
                    <option value="">Unassigned</option>
                    {users.filter((u) => u.role !== "member").map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.displayName} ({u.role})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <Button type="submit" disabled={!taskAssetId}>
                Create task
              </Button>
            </form>
          </Card>
        </div>
      ) : null}

      <Card>
        <CardTitle className="mb-3">Equipment Registry</CardTitle>
        {assets.length === 0 ? (
          <p className="text-sm text-[var(--color-text-secondary)]">No assets registered.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                  <th className="py-2 pr-3">Tag</th>
                  <th className="py-2 pr-3">Equipment</th>
                  <th className="py-2 pr-3">Location</th>
                  <th className="py-2 pr-3">Status</th>
                  {canManage ? <th className="py-2">Actions</th> : null}
                </tr>
              </thead>
              <tbody>
                {assets.map((a) => (
                  <tr key={a.id} className="border-b border-[var(--color-border)]">
                    <td className="py-2.5 pr-3 font-mono text-xs">{a.assetTag}</td>
                    <td className="py-2.5 pr-3 font-medium">{a.name}</td>
                    <td className="py-2.5 pr-3 text-xs">{a.location || "—"}</td>
                    <td className="py-2.5 pr-3">
                      <StatusBadge
                        tone={a.status === "in_service" ? "active" : a.status === "out_of_service" ? "danger" : "neutral"}
                        label={a.status.replaceAll("_", " ")}
                      />
                    </td>
                    {canManage ? (
                      <td className="flex flex-wrap gap-2 py-2">
                        {a.status !== "out_of_service" ? (
                          <Button type="button" variant="danger" onClick={() => void handleToggleAssetStatus(a, "out_of_service")}>
                            Mark out of service
                          </Button>
                        ) : (
                          <Button type="button" variant="secondary" onClick={() => void handleToggleAssetStatus(a, "in_service")}>
                            Return to service
                          </Button>
                        )}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <CardTitle className="mb-3">Maintenance Tasks</CardTitle>
        {tasks.length === 0 ? (
          <p className="text-sm text-[var(--color-text-secondary)]">No maintenance tasks.</p>
        ) : (
          <div className="space-y-2">
            {tasks.map((t) => {
              const canUpdateTask = canManage || (user?.role === "trainer" && t.assigneeUserId === user.id);
              return (
                <div key={t.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--color-border)] p-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium">{t.description}</p>
                      <StatusBadge tone={t.status === "done" ? "active" : t.overdue ? "danger" : "warning"} label={t.overdue ? "Overdue" : t.status.replaceAll("_", " ")} />
                    </div>
                    <p className="text-xs text-[var(--color-text-secondary)]">Due {t.dueOn}</p>
                  </div>
                  {canUpdateTask && t.status !== "done" ? (
                    <div className="flex flex-wrap gap-2">
                      {t.status === "open" ? (
                        <Button type="button" variant="secondary" onClick={() => void handleUpdateTaskStatus(t, "in_progress")}>
                          Start
                        </Button>
                      ) : null}
                      <Button type="button" onClick={() => void handleUpdateTaskStatus(t, "done")}>
                        Mark done
                      </Button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
