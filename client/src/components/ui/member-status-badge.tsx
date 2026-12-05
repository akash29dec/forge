import React from "react";
import type { DerivedMemberStatus } from "@/demo/types";
import { StatusBadge, type ForgeStatusTone } from "./status-badge";

const MAP: Record<DerivedMemberStatus, { tone: ForgeStatusTone; label: string }> = {
  active: { tone: "active", label: "Active" },
  frozen: { tone: "warning", label: "Frozen" },
  scheduled: { tone: "scheduled", label: "Scheduled" },
  expired: { tone: "danger", label: "Expired" },
  none: { tone: "neutral", label: "No plan" },
  anonymized: { tone: "neutral", label: "Anonymized" },
};

export function MemberStatusBadge({ status }: { status: DerivedMemberStatus }) {
  const cfg = MAP[status];
  return <StatusBadge tone={cfg.tone} label={cfg.label} />;
}
