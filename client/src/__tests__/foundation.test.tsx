import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi, afterEach } from "vitest";
import { getForgeMode, isDemoMode } from "@/lib/data/mode";
import { createForgeApiClient } from "@/lib/api/client";
import { isCacheableStaticPath } from "@/lib/pwa/sw-rules";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  ROLE_PRESETS,
  createDefaultPreferences,
  normalizePreferences,
} from "@/lib/customization/preferences";

describe("M0 Foundation Frontend Guards", () => {
  const originalEnv = process.env.NEXT_PUBLIC_FORGE_MODE;

  afterEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = originalEnv;
    vi.restoreAllMocks();
  });

  it("defaults operating mode safely to server unless explicitly demo", () => {
    delete process.env.NEXT_PUBLIC_FORGE_MODE;
    expect(getForgeMode()).toBe("server");
    expect(isDemoMode()).toBe(false);

    process.env.NEXT_PUBLIC_FORGE_MODE = "demo";
    expect(getForgeMode()).toBe("demo");
    expect(isDemoMode()).toBe(true);
  });

  it("never caches /api/*, _rsc queries, or RSC component requests in service worker", () => {
    const origin = "https://forge.example.com";
    expect(isCacheableStaticPath("https://forge.example.com/offline", "GET", origin)).toBe(true);
    expect(isCacheableStaticPath("https://forge.example.com/_next/static/chunks/app.js", "GET", origin)).toBe(true);

    expect(isCacheableStaticPath("https://forge.example.com/api/v1/members", "GET", origin)).toBe(false);
    expect(isCacheableStaticPath("https://forge.example.com/members?_rsc=123", "GET", origin)).toBe(false);
    expect(isCacheableStaticPath("https://forge.example.com/members", "GET", origin, "text/x-component")).toBe(false);
    expect(isCacheableStaticPath("https://forge.example.com/offline", "POST", origin)).toBe(false);
  });

  it("attaches X-CSRF-TOKEN on state-changing requests and omits it on GET", async () => {
    const capturedRequests: Request[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (input instanceof Request) {
        capturedRequests.push(input);
      }
      return new Response(
        JSON.stringify({ authenticated: false, user: null, csrfToken: "csrf_test_token_123", expiresAt: null }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = createForgeApiClient(() => "csrf_test_token_123", "https://forge.example.com");
    await client.GET("/api/v1/session");
    expect(capturedRequests[0]?.headers.get("X-CSRF-TOKEN")).toBeNull();

    await client.POST("/api/v1/session" as never);
    expect(capturedRequests[1]?.headers.get("X-CSRF-TOKEN")).toBe("csrf_test_token_123");
  });

  it("renders StatusBadge with accessible text label alongside icon", () => {
    render(<StatusBadge tone="active" label="Active" />);
    expect(screen.getByText("Active")).toBeInTheDocument();
  });

  it("normalizes preferences safely across all 18 views, hidden KPIs, and role presets", () => {
    const base = createDefaultPreferences();
    expect(Object.keys(base.views)).toHaveLength(18);
    expect(base.dashboard.hiddenKpis).toEqual([]);

    const normalized = normalizePreferences({
      accentPreset: "emerald",
      dashboard: { hiddenKpis: ["revenue", "invalid_kpi"], hiddenSections: ["kpis", "bogus"] },
      views: { inventory: { density: "compact", pageSize: 20, hiddenColumns: ["unitCost"], defaultFilter: "low" } },
    });
    expect(normalized.accentPreset).toBe("emerald");
    expect(normalized.dashboard.hiddenKpis).toEqual(["revenue"]);
    expect(normalized.dashboard.hiddenSections).toEqual(["kpis"]);
    expect(normalized.views.inventory).toEqual({
      hiddenColumns: ["unitCost"],
      density: "compact",
      pageSize: 20,
      defaultFilter: "low",
    });

    const floor = ROLE_PRESETS.trainer_floor.apply({ ...base, accentPreset: "sky", brandTagline: "IRON STUDIO" });
    expect(floor.accentPreset).toBe("sky");
    expect(floor.brandTagline).toBe("IRON STUDIO");
    expect(floor.dashboard.hiddenKpis).toEqual(["revenue", "outstanding"]);
    expect(floor.nav.hiddenHrefs).toContain("/billing");
  });
});
