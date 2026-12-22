// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { routes } from "@/server/api/registry";
import { parseHave, settingsInput } from "@/server/features/student-app";
import { presign } from "@/server/platform/r2";
import { sectionForApiPath } from "@/lib/access/sections";
import { defaultSettings, isAnimationRef, isButtonTarget, isImageRef, normalizeSettings, SECTION_TYPES } from "@/lib/student-app/config";

describe("Student app design", () => {
  it("accepts the default design and refuses unknown sections, repeats and unsafe links", () => {
    const design = defaultSettings();
    expect(settingsInput({ ...design })).toEqual(design);
    const section = design.sections[0]!;
    expect(() => settingsInput({ ...design, sections: [section, section] })).toThrow(/once/);
    expect(() => settingsInput({ ...design, sections: [{ ...section, type: "ads" }] })).toThrow();
    expect(() => settingsInput({ ...design, links: [{ label: "Hi", icon: "link", url: "javascript:alert(1)" }] })).toThrow(/https/);
    expect(() => settingsInput({ ...design, motion: { ...design.motion, bannerSeconds: 99 } })).toThrow();
  });

  it("keeps saved order and adds sections that were invented later, so old designs still open", () => {
    const { sections } = normalizeSettings({ sections: [{ type: "fees", visible: false, title: "Dues" }, { type: "gone", visible: true }], motion: null, links: "x" });
    expect(sections[0]).toEqual({ type: "fees", visible: false, title: "Dues" });
    expect(sections.map((s) => s.type).sort()).toEqual(SECTION_TYPES.map((s) => s.type).sort());
  });

  it("keeps a way home in the side menu and refuses unsafe menu links and repeated cards", () => {
    const design = defaultSettings();
    const menu = [{ target: "screen:fees", label: "Payment", icon: "wallet", visible: true }, { target: "https://youtube.com/@academy", label: "Videos", icon: "video", visible: true }];
    const saved = settingsInput({ ...design, menu, cards: [{ key: "balance", label: "Dues", visible: true }], look: { theme: "dark", cards: "academy" } });
    expect(saved.menu[0]).toMatchObject({ target: "screen:home", visible: true });
    expect(saved.menu.filter((m) => m.visible).map((m) => m.label)).toEqual(["Home", "Payment", "Videos"]);
    expect(saved.cards.filter((c) => c.visible)).toEqual([{ key: "balance", label: "Dues", visible: true }]);
    expect(saved.look).toEqual({ theme: "dark", cards: "academy" });
    expect(settingsInput({ ...design, menu: [{ ...design.menu[0]!, visible: false }] }).menu[0]!.visible).toBe(true);
    expect(() => settingsInput({ ...design, menu: [{ ...menu[1]!, target: "javascript:alert(1)" }] })).toThrow(/https/);
    expect(() => settingsInput({ ...design, cards: [design.cards[0]!, design.cards[0]!] })).toThrow(/once/);
  });

  it("only allows safe pictures, animations and button targets", () => {
    expect(isImageRef("https://example.com/a.jpg")).toBe(true);
    expect(isImageRef("http://example.com/a.jpg")).toBe(false);
    expect(isImageRef("data:image/svg+xml,x")).toBe(false);
    expect(isAnimationRef("confetti")).toBe(true);
    expect(isAnimationRef("unknown")).toBe(false);
    expect(isButtonTarget("screen:events")).toBe(true);
    expect(isButtonTarget("javascript:alert(1)")).toBe(false);
  });
});

describe("Student app API", () => {
  it("treats an unreadable list of held parts as holding nothing", () => {
    expect(parseHave(null)).toEqual({ brand: null, content: null, me: null });
    expect(parseHave("brand.4,content.0a1b,me.ff")).toEqual({ brand: 4, content: "0a1b", me: "ff" });
    expect(parseHave("brand.x,content.' OR 1=1,me.")).toEqual({ brand: null, content: null, me: null });
    expect(parseHave("brand.abc").brand).toBeNull();
  });

  it("lets only managers design, and only students sync and reply", () => {
    const access = (method: string, path: string) => routes.find((r) => r.method === method && r.path === path)?.access;
    for (const [method, path] of [["GET", "/app/content"], ["PUT", "/app/settings"], ["POST", "/app/banners"], ["POST", "/app/events"], ["POST", "/app/media"]] as const) {
      expect(access(method, path)).toEqual(["owner", "manager"]);
    }
    expect(access("GET", "/app/sync")).toEqual(["member"]);
    expect(access("PUT", "/app/events/{id}/reply")).toEqual(["member"]);
    expect(sectionForApiPath("/app/banners/{id}")).toBe("student_app");
  });

  it("signs R2 links the same way the AWS SDK does", () => {
    const store = { accountId: "a".repeat(32), bucket: "forge-media", accessKeyId: "AKID", secretAccessKey: "SECRET" };
    const now = new Date("2026-12-21T10:00:00Z");
    const signature = (url: string) => new URL(url).searchParams.get("X-Amz-Signature");
    expect(signature(presign(store, "PUT", "media/b_1/abc.webp", { expiresSeconds: 300, now, headers: { "content-type": "image/webp", "content-length": "1234" } }))).toBe("065115e4d2cb37bc39b669cd12fbbe601c591359bcefbec0a9ea2bbb75293a61");
    expect(signature(presign(store, "GET", "media/b_1/abc.webp", { expiresSeconds: 300, now }))).toBe("b1dd0ceb60108f7215f0e9c965e2623d20ce4465fff175ede05697790bb5192b");
  });
});
