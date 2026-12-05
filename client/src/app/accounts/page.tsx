"use client";

import React, { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ViewCustomizer } from "@/components/ui/section-customizer";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { useCustomization } from "@/lib/customization/preferences";
import { isDemoMode } from "@/lib/data/mode";

interface UserRow {
  id: string;
  email: string;
  displayName: string;
  role: string;
  status: string;
  mustChangePassword: boolean;
  version: number;
  branchIds?: string[];
}

interface SessionRow {
  id: string;
  sessionId: string;
  createdAt: string;
  lastSeenAt: string;
  idleExpiresAt: string;
  clientSummary: string | null;
}

export default function AccountsPage() {
  const demo = isDemoMode();
  const { user: currentUser, branchId, branches, apiFetch, authenticated } = useSession();
  const { prefs } = useCustomization();
  const accView = prefs.views.accounts;
  const [users, setUsers] = useState<UserRow[]>([]);
  const [scopeOverride, setScopeOverride] = useState<boolean | null>(null);
  const scopeAll = scopeOverride ?? accView.defaultFilter === "all";
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState("reception");
  const [createBranchIds, setCreateBranchIds] = useState<string[]>([]);
  const [editingBranchUser, setEditingBranchUser] = useState<UserRow | null>(null);
  const [editBranchIds, setEditBranchIds] = useState<string[]>([]);
  const [revealedPassword, setRevealedPassword] = useState<{ label: string; password: string } | null>(null);
  const [selectedSessionsUser, setSelectedSessionsUser] = useState<UserRow | null>(null);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  const branchNameById = React.useMemo(
    () => new Map(branches.map((b) => [b.id, b.name])),
    [branches],
  );

  const loadUsers = useCallback(async (allBranches = scopeAll) => {
    if (demo || !authenticated) return;
    try {
      const qs = allBranches && currentUser?.role === "owner" ? "?scope=all" : "";
      const { data } = await apiFetch<{ items: UserRow[] }>(`/api/v1/users${qs}`);
      setUsers(data.items);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load accounts.");
    }
  }, [apiFetch, authenticated, currentUser, demo, scopeAll]);

  useEffect(() => {
    let active = true;
    if (!demo && authenticated) {
      const qs = scopeAll && currentUser?.role === "owner" ? "?scope=all" : "";
      void apiFetch<{ items: UserRow[] }>(`/api/v1/users${qs}`)
        .then(({ data }) => {
          if (active) setUsers(data.items);
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, currentUser?.role, demo, scopeAll]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setRevealedPassword(null);
    try {
      const assignedIds = createBranchIds.length > 0 ? createBranchIds : (branchId ? [branchId] : undefined);
      const { data } = await apiFetch<{ user: UserRow; temporaryPassword: string }>("/api/v1/users", {
        method: "POST",
        body: {
          email: email.trim(),
          displayName: displayName.trim(),
          role,
          memberId: null,
          trainerId: null,
          branchIds: assignedIds,
        },
      });
      setRevealedPassword({ label: `${email.trim()} (${role})`, password: data.temporaryPassword });
      setEmail("");
      setDisplayName("");
      setCreateBranchIds([]);
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create account.");
    }
  };

  const handleSaveUserBranches = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBranchUser || editBranchIds.length === 0) return;
    setError(null);
    try {
      await apiFetch(`/api/v1/users/${editingBranchUser.id}/branches`, {
        method: "PUT",
        body: { branchIds: editBranchIds },
      });
      setEditingBranchUser(null);
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to update branch access.");
    }
  };

  const handleToggleStatus = async (u: UserRow) => {
    setError(null);
    const endpoint = u.status === "active" ? `/api/v1/users/${u.id}/disable` : `/api/v1/users/${u.id}/enable`;
    try {
      await apiFetch(endpoint, { method: "POST" });
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to update account status.");
    }
  };

  const handleResetPassword = async (u: UserRow) => {
    setError(null);
    try {
      const { data } = await apiFetch<{ temporaryPassword: string }>(`/api/v1/users/${u.id}/reset-password`, {
        method: "POST",
      });
      setRevealedPassword({ label: `Password reset for ${u.displayName}`, password: data.temporaryPassword });
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to reset password.");
    }
  };

  const handleLoadSessions = async (u: UserRow) => {
    setError(null);
    try {
      const { data } = await apiFetch<{ items: SessionRow[] }>(`/api/v1/users/${u.id}/sessions`);
      setSelectedSessionsUser(u);
      setSessions(data.items);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load user sessions.");
    }
  };

  const handleRevokeSession = async (userId: string, sessionId: string) => {
    setError(null);
    try {
      await apiFetch(`/api/v1/users/${userId}/sessions/${sessionId}/revoke`, { method: "POST" });
      if (selectedSessionsUser) await handleLoadSessions(selectedSessionsUser);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to revoke session.");
    }
  };

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Accounts & Roles" subtitle="Provision staff accounts, manage roles, and revoke active sessions" />
        <Card>
          <CardTitle>Staff Accounts</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
            User credential and session management is available in server mode. Use the demo banner role switcher to test roles.
          </p>
        </Card>
      </div>
    );
  }

  const showRole = !accView.hiddenColumns.includes("role");
  const showBranches = !accView.hiddenColumns.includes("branches");
  const showStatus = !accView.hiddenColumns.includes("status");
  const showActions = !accView.hiddenColumns.includes("actions");
  const cellPad = accView.density === "compact" ? "py-1.5" : "py-2.5";
  const displayedUsers = users.slice(0, accView.pageSize);
  const colSpanCount =
    1 + (showRole ? 1 : 0) + (showBranches ? 1 : 0) + (showStatus ? 1 : 0) + (showActions ? 1 : 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Accounts & Roles"
        subtitle="Provision staff accounts, manage roles, and revoke active sessions"
        actions={
          <ViewCustomizer
            sectionKey="accounts"
            title="Staff Accounts"
            columns={[
              { id: "role", label: "Role" },
              { id: "branches", label: "Branches" },
              { id: "status", label: "Status" },
              { id: "actions", label: "Actions" },
            ]}
            filterOptions={
              currentUser?.role === "owner" && branches.length > 1
                ? [
                    { value: "branch", label: "Current branch" },
                    { value: "all", label: "All branches" },
                  ]
                : undefined
            }
            onApplyFilter={(val) => setScopeOverride(val === "all")}
          />
        }
      />

      {revealedPassword ? (
        <div role="status" className="rounded-lg border border-[var(--color-accent)]/40 bg-[var(--color-info-bg)] p-4 text-sm">
          <p className="font-semibold text-[var(--color-accent-text)]">One-time temporary password ({revealedPassword.label})</p>
          <p className="mt-1 font-mono text-base font-bold text-[var(--color-text-primary)]">{revealedPassword.password}</p>
          <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
            Share securely once. The user must change it immediately upon sign-in.
          </p>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardTitle className="mb-3">Create account</CardTitle>
          <form onSubmit={handleCreate} className="space-y-3">
            <div>
              <label htmlFor="acc-name" className="mb-1 block text-xs font-medium">
                Display name (required)
              </label>
              <input
                id="acc-name"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="acc-email" className="mb-1 block text-xs font-medium">
                Email (required)
              </label>
              <input
                id="acc-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="acc-role" className="mb-1 block text-xs font-medium">
                Role
              </label>
              <select
                id="acc-role"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              >
                {currentUser?.role === "owner" ? <option value="owner">Owner</option> : null}
                {currentUser?.role === "owner" ? <option value="manager">Manager</option> : null}
                <option value="reception">Reception</option>
                <option value="trainer">Trainer</option>
                <option value="member">Member</option>
              </select>
            </div>
            {currentUser?.role === "owner" && branches.length > 0 ? (
              <div>
                <p className="mb-1.5 text-xs font-medium">Branch access</p>
                <div className="space-y-1.5 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2.5">
                  {branches.map((b) => {
                    const effectiveIds = createBranchIds.length > 0 ? createBranchIds : (branchId ? [branchId] : []);
                    const checked = effectiveIds.includes(b.id);
                    return (
                      <label key={b.id} className="flex cursor-pointer items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const base = createBranchIds.length > 0 ? createBranchIds : (branchId ? [branchId] : []);
                            if (e.target.checked) {
                              setCreateBranchIds(Array.from(new Set([...base, b.id])));
                            } else {
                              const next = base.filter((id) => id !== b.id);
                              if (next.length > 0) setCreateBranchIds(next);
                            }
                          }}
                        />
                        <span>{b.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : null}
            <Button type="submit" className="w-full">
              Create user
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-2">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <CardTitle>{scopeAll ? "All organization users" : "Branch users"}</CardTitle>
            {currentUser?.role === "owner" && branches.length > 1 ? (
              <div className="inline-flex rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setScopeOverride(false)}
                  className={`rounded-md px-2.5 py-1 font-medium ${!scopeAll ? "bg-[var(--color-accent)] text-[var(--color-accent-ink)]" : "text-[var(--color-text-secondary)]"}`}
                >
                  Current branch
                </button>
                <button
                  type="button"
                  onClick={() => setScopeOverride(true)}
                  className={`rounded-md px-2.5 py-1 font-medium ${scopeAll ? "bg-[var(--color-accent)] text-[var(--color-accent-ink)]" : "text-[var(--color-text-secondary)]"}`}
                >
                  All branches
                </button>
              </div>
            ) : null}
          </div>
          <div tabIndex={0} role="region" aria-label="Staff accounts table" className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                  <th className="py-2 pr-3">User</th>
                  {showRole ? <th className="py-2 pr-3">Role</th> : null}
                  {showBranches ? <th className="py-2 pr-3">Branches</th> : null}
                  {showStatus ? <th className="py-2 pr-3">Status</th> : null}
                  {showActions ? <th className="py-2">Actions</th> : null}
                </tr>
              </thead>
              <tbody>
                {displayedUsers.length === 0 ? (
                  <tr>
                    <td colSpan={colSpanCount} className="py-6 text-center text-xs text-[var(--color-text-secondary)]">
                      No staff or member accounts found.
                    </td>
                  </tr>
                ) : (
                  displayedUsers.map((u) => (
                    <tr key={u.id} className="border-b border-[var(--color-border)]">
                      <td className={`${cellPad} pr-3`}>
                        <p className="font-medium">{u.displayName}</p>
                        <p className="text-xs text-[var(--color-text-secondary)]">{u.email}</p>
                      </td>
                      {showRole ? <td className={`${cellPad} pr-3 capitalize`}>{u.role}</td> : null}
                      {showBranches ? (
                        <td className={`${cellPad} pr-3`}>
                          <div className="flex flex-wrap gap-1">
                            {(u.branchIds ?? (branchId ? [branchId] : [])).map((bid) => (
                              <span
                                key={bid}
                                className="inline-flex items-center rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--color-text-secondary)]"
                              >
                                {branchNameById.get(bid) ?? bid}
                              </span>
                            ))}
                          </div>
                        </td>
                      ) : null}
                      {showStatus ? (
                        <td className={`${cellPad} pr-3`}>
                          <StatusBadge tone={u.status === "active" ? "active" : "danger"} label={u.status} />
                        </td>
                      ) : null}
                      {showActions ? (
                        <td className={cellPad}>
                          <div className="flex flex-wrap gap-2">
                            <Button type="button" variant="secondary" onClick={() => void handleResetPassword(u)}>
                              Reset password
                            </Button>
                            <Button type="button" variant="secondary" onClick={() => void handleToggleStatus(u)}>
                              {u.status === "active" ? "Disable" : "Enable"}
                            </Button>
                            {currentUser?.role === "owner" ? (
                              <>
                                {branches.length > 1 ? (
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    onClick={() => {
                                      setEditingBranchUser(u);
                                      setEditBranchIds(u.branchIds ?? (branchId ? [branchId] : []));
                                    }}
                                  >
                                    Branches
                                  </Button>
                                ) : null}
                                <Button type="button" variant="secondary" allowOffline onClick={() => void handleLoadSessions(u)}>
                                  Sessions
                                </Button>
                              </>
                            ) : null}
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {editingBranchUser ? (
        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Assign branches for {editingBranchUser.displayName}</CardTitle>
            <Button type="button" variant="ghost" onClick={() => setEditingBranchUser(null)}>
              Cancel
            </Button>
          </div>
          <form onSubmit={handleSaveUserBranches} className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {branches.map((b) => {
                const checked = editBranchIds.includes(b.id);
                return (
                  <label
                    key={b.id}
                    className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
                      checked
                        ? "border-[var(--color-accent)]/40 bg-[var(--color-accent)]/10 text-[var(--color-text-primary)]"
                        : "border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={checked && editBranchIds.length <= 1}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setEditBranchIds((prev) => Array.from(new Set([...prev, b.id])));
                        } else {
                          setEditBranchIds((prev) => (prev.length > 1 ? prev.filter((id) => id !== b.id) : prev));
                        }
                      }}
                    />
                    <span>{b.name}</span>
                  </label>
                );
              })}
            </div>
            <p className="text-[11px] text-[var(--color-text-secondary)]">
              At least one branch must remain assigned per account.
            </p>
            <div className="flex items-center gap-2">
              <Button type="submit">Save branch access</Button>
            </div>
          </form>
        </Card>
      ) : null}

      {selectedSessionsUser ? (
        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Active sessions for {selectedSessionsUser.displayName}</CardTitle>
            <Button type="button" variant="ghost" onClick={() => setSelectedSessionsUser(null)}>
              Close
            </Button>
          </div>
          {sessions.length === 0 ? (
            <p className="text-sm text-[var(--color-text-secondary)]">No active sessions.</p>
          ) : (
            <div tabIndex={0} role="region" aria-label="User active sessions" className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                    <th className="py-2 pr-3">Prefix</th>
                    <th className="py-2 pr-3">Last seen</th>
                    <th className="py-2 pr-3">Client</th>
                    <th className="py-2">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((s) => (
                    <tr key={s.id} className="border-b border-[var(--color-border)]">
                      <td className="py-2 pr-3 font-mono text-xs">{s.id}</td>
                      <td className="py-2 pr-3 text-xs">{s.lastSeenAt.slice(0, 19).replace("T", " ")}</td>
                      <td className="py-2 pr-3 text-xs">{s.clientSummary ?? "Browser"}</td>
                      <td className="py-2">
                        <Button
                          type="button"
                          variant="danger"
                          onClick={() => void handleRevokeSession(selectedSessionsUser.id, s.sessionId)}
                        >
                          Revoke
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : null}
    </div>
  );
}
