// @vitest-environment node
import { describe, expect, it } from "vitest";
import { importKey, openPiece, sealPiece } from "@/lib/courses/cipher";
import { cleanCode, fromBase64, lengthText, OFFLINE_DAYS, priceWith, SEAL_BYTES, toBase64 } from "@/lib/courses/shared";
import { planVideo } from "@/lib/media/plan";
import type { AppPersonal } from "@/lib/student-app/config";
import { offlineProblem } from "../../../student-app/src/lib/downloads";
import { picturePdf } from "@/lib/courses/pdf-compress";
import { canSaveVideos, charges, plansOf, readOptions, validityText } from "@/lib/courses/terms";

describe("Course videos are locked", () => {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const lesson = new TextEncoder().encode("moof mdat of a dance lesson");

  it("hides the video and opens it again with its key", async () => {
    const sealed = await sealPiece(await importKey(raw, "encrypt"), "v1", 3, lesson);
    expect(sealed.byteLength).toBe(lesson.length + SEAL_BYTES);
    expect(Buffer.from(sealed).includes("moof")).toBe(false);
    expect(new Uint8Array(await openPiece(await importKey(raw, "decrypt"), "v1", 3, sealed))).toEqual(lesson);
  });

  it("refuses another key, another video, another place and changed bytes", async () => {
    const sealed = await sealPiece(await importKey(raw, "encrypt"), "v1", 3, lesson);
    const key = await importKey(raw, "decrypt");
    const other = await importKey(crypto.getRandomValues(new Uint8Array(32)), "decrypt");
    const changed = new Uint8Array(sealed.slice(0));
    changed[2]! ^= 1;
    for (const attempt of [() => openPiece(other, "v1", 3, sealed), () => openPiece(key, "v2", 3, sealed), () => openPiece(key, "v1", 4, sealed), () => openPiece(key, "v1", 3, changed)]) {
      await expect(attempt()).rejects.toThrow(/damaged/);
    }
  });

  it("gives a key that scripts cannot read back", async () => {
    await expect(crypto.subtle.exportKey("raw", await importKey(raw, "decrypt"))).rejects.toThrow();
    expect(fromBase64(toBase64(raw))).toEqual(raw);
  });
});

describe("Course prices", () => {
  it("takes a coupon off without going below zero", () => {
    expect(priceWith(149900, null)).toBe(149900);
    expect(priceWith(149900, { percentOff: 20, amountOffMinor: null })).toBe(119920);
    expect(priceWith(5000, { percentOff: null, amountOffMinor: 9000 })).toBe(0);
    expect(priceWith(5000, { percentOff: 100, amountOffMinor: null })).toBe(0);
    expect(cleanCode(" dance 20 ")).toBe("DANCE20");
    expect(lengthText(40)).toBe("40 s");
  });
});

describe("HD lessons", () => {
  const film = { width: 3840, height: 2160, frameRate: 30, durationSeconds: 600, bytes: 3_000_000_000 };
  it("keeps 1080 lines with HD on, 720 with it off, and never enlarges", () => {
    expect(planVideo(film, "hd")).toMatchObject({ width: 1920, height: 1080 });
    expect(planVideo(film)).toMatchObject({ width: 1280, height: 720 });
    expect(planVideo({ ...film, width: 640, height: 360 }, "hd")).toMatchObject({ width: 640, height: 360 });
    expect(planVideo({ ...film, width: 2160, height: 3840 }, "hd")).toMatchObject({ width: 1080, height: 1920 });
  });
});

describe("Watching a saved lesson without internet", () => {
  const now = Date.parse("2027-01-31T10:00:00Z");
  const days = (n: number) => now - n * 86_400_000;
  const me = (endsAt: string | null = null) => ({ courses: { owned: [{ courseId: "c1", endsAt }], done: [], waiting: [] } }) as unknown as AppPersonal;
  it("plays only while the course is the student's and the phone was online recently", () => {
    expect(offlineProblem(me(), "c1", days(2), now)).toBeNull();
    expect(offlineProblem(me(), "c2", days(2), now)).toMatch(/no longer in your account/);
    expect(offlineProblem(me("2027-01-30T00:00:00Z"), "c1", days(2), now)).toMatch(/no longer in your account/);
    expect(offlineProblem(me(), "c1", days(OFFLINE_DAYS + 1), now)).toMatch(/Connect to the internet/);
    expect(offlineProblem(me(), "c1", null, now)).toMatch(/Connect to the internet/);
  });
  it("notices a clock that was turned back", () => {
    expect(offlineProblem(me(), "c1", now + 5 * 86_400_000, now)).toMatch(/date is wrong/);
  });
});

describe("Course builder rules", () => {
  const options = (patch: Record<string, unknown> = {}) => readOptions(patch);

  it("adds tax and the handling charge on top, unless the price already has them", () => {
    const added = charges(100_000, { percentOff: 10, amountOffMinor: null }, options({ tax: { on: true, percent: 18 }, handling: { percent: 2 } }));
    expect(added).toMatchObject({ discountMinor: 10_000, baseMinor: 90_000, taxMinor: 16_200, feeMinor: 2_124, totalMinor: 108_324 });
    const inside = charges(118_000, null, options({ tax: { on: true, percent: 18, inclusive: true }, handling: { percent: 2, academyPays: true } }));
    expect(inside).toMatchObject({ taxMinor: 18_000, feeMinor: 0, totalMinor: 118_000 });
  });

  it("reads courses saved before pricing plans, and settings that are out of range", () => {
    expect(plansOf({ priceMode: null, plans: null, priceMinor: 500_00, accessDays: 90 })).toEqual({ priceMode: "single", plans: [{ id: "pln_standard", count: 90, unit: "day", priceMinor: 500_00, discountMinor: 0 }] });
    expect(options({ tax: { on: true, percent: 900 }, pdfApp: "anything", restrict: { on: true, maxViews: -2 } })).toMatchObject({ tax: { percent: 18 }, pdfApp: "view", restrict: { on: true, maxViews: null } });
    expect(canSaveVideos(options({ restrict: { on: true, maxViews: 3 } }))).toBe(false);
    expect(validityText({ count: 1, unit: "month" })).toBe("1 month");
    expect(validityText({})).toBe("Lifetime");
  });

  it("writes a picture PDF whose index points at every object", async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const pdf = await picturePdf([{ jpeg, width: 10, height: 20, points: [100, 200] }, { jpeg, width: 10, height: 20, points: [100, 200] }]).arrayBuffer();
    const text = Buffer.from(pdf).toString("latin1");
    const start = Number(text.match(/startxref\n(\d+)/)![1]);
    expect(text.slice(start, start + 4)).toBe("xref");
    const offsets = [...text.matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(8);
    offsets.forEach((at, i) => expect(text.slice(at).startsWith(`${i + 1} 0 obj`)).toBe(true));
  });
});
