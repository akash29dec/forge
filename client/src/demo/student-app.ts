import type { AdminBanner, AdminContent, AdminEvent, BannerInput, EventInput, EventReply } from "@/lib/student-app/admin-api";
import { defaultSettings, normalizeSettings, type AppSettings } from "@/lib/student-app/config";

/** Browser-only App designer data for demo mode. */
const KEY = "forge.demo.student-app.v1";

function seed(): AdminContent {
  const inDays = (days: number, hour: number) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    date.setHours(hour, 0, 0, 0);
    return date.toISOString();
  };
  const banner = (id: string, sortOrder: number, patch: Partial<BannerInput>): AdminBanner => ({
    id, sortOrder, version: 1, title: "", body: null, imageRef: null, background: "brand", animationRef: null, buttonLabel: null,
    buttonTarget: null, audience: "all", audienceId: null, startsAt: inDays(-1, 9), endsAt: null, status: "published", ...patch,
  });
  const event = (id: string, days: number, hour: number, patch: Partial<EventInput> & { goingCount?: number }): AdminEvent => ({
    id, version: 1, goingCount: 0, title: "", description: null, venue: null, imageRef: null, background: "brand", animationRef: null,
    audience: "all", audienceId: null, startsAt: inDays(days, hour), endsAt: inDays(days, hour + 3), repliesOpen: true, status: "published", ...patch,
  });
  return {
    settings: { ...defaultSettings(), version: 0 },
    banners: [
      banner("ban_demo1", 0, { title: "Annual recital: costumes are ready", body: "Collect yours from the front desk this week.", animationRef: "sparkles", buttonLabel: "See the event", buttonTarget: "event:evt_demo1" }),
      banner("ban_demo2", 1, { title: "Bring a friend, dance for free", body: "One free trial class for every friend you bring.", background: "sunset", animationRef: "music" }),
    ],
    events: [
      event("evt_demo1", 12, 18, { title: "Annual recital", venue: "Town Hall auditorium", description: "Reach the green room by 5 pm in full costume.", background: "night", animationRef: "spotlight", goingCount: 18 }),
      event("evt_demo2", 5, 11, { title: "Hip-hop workshop", venue: "Studio B", description: "Three hours of foundation grooves. Bring water and a towel.", background: "ocean", goingCount: 9 }),
    ],
    uploadsReady: false,
  };
}

function read(): AdminContent {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as AdminContent;
  } catch {
    // fall through to fresh sample data
  }
  return seed();
}
function change<T>(edit: (state: AdminContent) => T): T {
  const state = read();
  const result = edit(state);
  try { window.localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* ignore quota errors in demo mode */ }
  return result;
}
const uid = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`;

function upsert<T extends { id: string; version: number }>(list: T[], input: object, prefix: string, extra: object, existing?: { id: string }): T {
  const index = list.findIndex((item) => item.id === existing?.id);
  const current = list[index];
  if (current) return (list[index] = { ...current, ...input, version: current.version + 1 });
  const added = { ...extra, ...input, id: uid(prefix), version: 1 } as unknown as T;
  list.push(added);
  return added;
}

export const demoStudentApp = {
  async load() { return read(); },
  async saveSettings(settings: AppSettings, version: number) {
    return change((state) => (state.settings = { ...normalizeSettings(settings), version: version + 1 }));
  },
  async saveBanner(input: Partial<BannerInput>, existing?: { id: string; version: number }) {
    return change((state) => upsert(state.banners, input, "ban", {}, existing));
  },
  async deleteBanner(id: string): Promise<unknown> {
    return change((state) => { state.banners = state.banners.filter((b) => b.id !== id); });
  },
  async saveEvent(input: Partial<EventInput>, existing?: { id: string; version: number }) {
    return change((state) => upsert(state.events, input, "evt", { goingCount: 0 }, existing));
  },
  async deleteEvent(id: string): Promise<unknown> {
    return change((state) => { state.events = state.events.filter((e) => e.id !== id); });
  },
  async replies(): Promise<EventReply[]> { return []; },
  async upload(): Promise<string> { throw new Error("Uploads need the live app. Paste a link in demo mode."); },
};
