import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultSettings, type SyncResponse } from "@/lib/student-app/config";

const saved = new Map<string, unknown>();
vi.mock("../../../student-app/src/lib/db", () => ({
  db: {
    get: async (_store: string, key: string) => structuredClone(saved.get(key)),
    set: async (_store: string, key: string, value: unknown) => { saved.set(key, structuredClone(value)); },
  },
}));
vi.mock("../../../student-app/src/lib/files", () => ({ syncFiles: async () => undefined, clearFiles: async () => undefined }));

const student = { id: "m1", code: "M-1", firstName: "Anaya", lastName: "Rao", phone: null, email: null, accessStatus: "active" };
const firstSync = {
  serverTime: "2026-12-21T10:00:00Z",
  brand: { hash: "1", data: { name: "Natya", shortName: "Natya", tagline: "", logoDataUrl: null, palette: [] } },
  content: { hash: "aa", data: { settings: defaultSettings(), banners: [], events: [], announcements: [], items: [], slots: [], courses: [] } },
  me: { hash: "bb", data: { student, branch: { name: "Main", timeZone: "Asia/Kolkata", currency: "INR" }, enrolments: [], invoices: [], batches: [], chats: [], classes: [], attendance: [], replies: {}, bookings: [], leave: [], payments: [], online: null, autopay: null, courses: { owned: [], done: [], waiting: [] } } },
} as SyncResponse;

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
let calls: string[];
let answer: (method: string, path: string) => Response;

beforeEach(() => {
  saved.clear();
  calls = [];
  vi.resetModules();
  vi.stubGlobal("__API_ORIGIN__", "");
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const call = `${init.method} ${url.replace("/api/v1", "")}`;
    calls.push(call);
    return answer(init.method!, url.replace("/api/v1", ""));
  }));
});
afterEach(() => vi.unstubAllGlobals());

const online = (method: string, path: string) =>
  path.startsWith("/app/sync") ? reply(200, path.includes("have=") ? { serverTime: "2026-12-21T11:00:00Z" } : firstSync)
    : reply(200, { csrfToken: "t", mustChangePassword: false });
const offline = () => { throw new TypeError("Failed to fetch"); };

async function openApp() {
  const store = await import("../../../student-app/src/lib/store");
  await store.start();
  return store;
}

describe("Student app offline", () => {
  it("opens from the phone's saved copy without internet, and asks only for changes when back online", async () => {
    answer = online;
    const first = await openApp();
    expect(first.getState().phase).toBe("signed-out");
    await first.signIn("a@example.com", "pw");
    expect(first.getState().me?.student.firstName).toBe("Anaya");

    vi.resetModules();
    answer = offline;
    const second = await openApp();
    expect(second.getState().phase).toBe("ready");
    expect(second.getState().me?.student.firstName).toBe("Anaya");
    await second.sync();
    expect(second.getState().phase).toBe("ready");

    answer = online;
    calls = [];
    await second.sync();
    expect(calls).toEqual(["GET /app/sync?have=brand.1,content.aa,me.bb"]);
    expect(second.getState().me?.student.firstName).toBe("Anaya");
  });

  it("keeps an answer given offline and sends it once there is a connection", async () => {
    answer = online;
    const app = await openApp();
    await app.signIn("a@example.com", "pw");
    answer = offline;
    await app.reply("evt_1", true);
    expect(app.replyFor("evt_1", app.getState())).toBe(true);
    expect(app.getState().pendingReplies).toEqual({ evt_1: true });

    answer = online;
    calls = [];
    await app.sync();
    expect(calls[0]).toBe("PUT /app/events/evt_1/reply");
    expect(app.getState().pendingReplies).toEqual({});
    expect(app.replyFor("evt_1", app.getState())).toBe(true);
  });

  it("keeps saved information readable when the sign-in has ended, and removes it on sign out", async () => {
    answer = online;
    const app = await openApp();
    await app.signIn("a@example.com", "pw");
    answer = () => reply(401, { type: "https://forge/problems/unauthenticated", detail: "Sign in." });
    await app.sync();
    expect(app.getState()).toMatchObject({ phase: "ready", needsSignIn: true });
    expect(app.getState().me).not.toBeNull();
    await app.signOut();
    expect(app.getState()).toMatchObject({ phase: "signed-out", me: null, content: null });
    expect(saved.get("data")).toMatchObject({ me: null, content: null });
  });

  it("picks up changes when the student returns or touches the app, and asks nothing while it lies unused", async () => {
    answer = online;
    const app = await openApp();
    await app.signIn("a@example.com", "pw");
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);
      const settle = () => vi.waitFor(() => expect(app.getState().syncing).toBe(false));
      calls = [];
      later(10);
      app.syncIfStale();
      app.syncOnUse();
      expect(calls).toEqual([]);
      later(10);
      app.syncIfStale();
      await settle();
      expect(calls).toHaveLength(1);
      later(50);
      app.syncOnUse();
      expect(app.getState().syncing).toBe(false);
      later(11);
      app.syncOnUse();
      app.syncOnUse();
      await settle();
      expect(calls).toHaveLength(2);
      // A connection that fails is not tried again on every touch.
      answer = offline;
      later(61);
      app.syncOnUse();
      await settle();
      app.syncOnUse();
      expect(app.getState().syncing).toBe(false);
      expect(calls).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
