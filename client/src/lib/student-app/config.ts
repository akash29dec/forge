/**
 * What an admin can control in the student app: home sections, motion, quick
 * links, banner looks and animations.
 *
 * Shared by the API (to validate), the App designer page (to edit) and the
 * student app itself (to draw), so all three always agree. No framework or
 * server imports in here: the app bundle includes this file.
 */

export const SECTION_TYPES = [
  { type: "banners", label: "Banners", hint: "The sliding banners you publish", title: "" },
  { type: "next_classes", label: "Next classes", hint: "The student's upcoming classes", title: "Your next classes" },
  { type: "events", label: "Events", hint: "Workshops, recitals and shows", title: "Events" },
  { type: "fees", label: "Fees", hint: "Fee plan, end date and anything unpaid", title: "Fees" },
  { type: "announcements", label: "Announcements", hint: "Notices from the Announcements page", title: "Announcements" },
  { type: "attendance", label: "Attendance", hint: "Classes attended this month", title: "Your practice" },
  { type: "batches", label: "My batches", hint: "Weekly batch timings", title: "My batches" },
  { type: "links", label: "Quick links", hint: "Buttons such as WhatsApp, Instagram or Call us", title: "Quick links" },
] as const;

export type SectionType = (typeof SECTION_TYPES)[number]["type"];
export interface AppSection { type: SectionType; visible: boolean; title: string }

export const ENTRANCES = ["none", "fade", "rise", "slide", "pop"] as const;
export const SPEEDS = ["slow", "normal", "fast"] as const;
export interface AppMotion {
  /** How home sections appear. */
  entrance: (typeof ENTRANCES)[number];
  speed: (typeof SPEEDS)[number];
  /** Animation on the opening screen, or null. */
  opening: string | null;
  /** Seconds between banners; 0 means students swipe by hand. */
  bannerSeconds: number;
  /** Animation played when a student taps "I'm coming", or null. */
  celebrate: string | null;
}

export const LINK_ICONS = ["link", "whatsapp", "phone", "instagram", "youtube", "map", "mail"] as const;
export interface AppLink { label: string; icon: (typeof LINK_ICONS)[number]; url: string }

/** Animations that ship inside the app, so they also play offline. */
export const ANIMATIONS = [
  { key: "confetti", label: "Confetti" },
  { key: "sparkles", label: "Sparkles" },
  { key: "music", label: "Music notes" },
  { key: "spotlight", label: "Spotlight" },
  { key: "pulse", label: "Rhythm pulse" },
  { key: "hearts", label: "Hearts" },
] as const;
const ANIMATION_KEYS: ReadonlySet<string> = new Set(ANIMATIONS.map((a) => a.key));

export const BACKGROUNDS = [
  { key: "brand", label: "Academy colour" },
  { key: "sunset", label: "Sunset" },
  { key: "ocean", label: "Ocean" },
  { key: "forest", label: "Forest" },
  { key: "night", label: "Night stage" },
  { key: "marigold", label: "Marigold" },
] as const;
export type BackgroundKey = (typeof BACKGROUNDS)[number]["key"];
export const BACKGROUND_KEYS = BACKGROUNDS.map((b) => b.key) as unknown as readonly [BackgroundKey, ...BackgroundKey[]];

/** Screens a banner button can open. */
export const APP_SCREENS = [
  { key: "home", label: "Home" },
  { key: "classes", label: "Classes" },
  { key: "events", label: "Events" },
  { key: "fees", label: "Fees" },
  { key: "profile", label: "Profile" },
] as const;

export const MEDIA_KEY = /^media\/[A-Za-z0-9_-]{2,64}\/[a-f0-9]{32}\.(webp|jpg|png|lottie|json)$/;
const LINK_URL = /^(https:\/\/[^\s"'<>\\]+|tel:\+?[0-9 ()-]{5,20}|mailto:[^\s"'<>\\]+@[^\s"'<>\\]+)$/i;

function isHttps(value: string): boolean {
  if (value.length > 600 || /[\s"'<>\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** A picture: an https link or an uploaded file's key. */
export function isImageRef(value: string): boolean {
  return MEDIA_KEY.test(value) ? /\.(webp|jpg|png)$/.test(value) : isHttps(value);
}

/** An animation: one of ours, an uploaded .lottie/.json file, or a lottie.host link. */
export function isAnimationRef(value: string): boolean {
  if (ANIMATION_KEYS.has(value)) return true;
  if (MEDIA_KEY.test(value)) return /\.(lottie|json)$/.test(value);
  return isHttps(value) && new URL(value).hostname === "lottie.host";
}

export function isBuiltInAnimation(value: string): boolean {
  return ANIMATION_KEYS.has(value);
}

/** Where a banner button leads: `screen:<key>`, `event:<id>` or a web, phone or mail link. */
export function isButtonTarget(value: string): boolean {
  if (value.startsWith("screen:")) return APP_SCREENS.some((s) => `screen:${s.key}` === value);
  if (value.startsWith("event:")) return /^event:[A-Za-z0-9_-]{2,64}$/.test(value);
  return value.length <= 600 && LINK_URL.test(value);
}

export function isLinkUrl(value: string): boolean {
  return value.length <= 600 && LINK_URL.test(value);
}

export interface AppSettings { sections: AppSection[]; motion: AppMotion; links: AppLink[] }

export const DEFAULT_MOTION: AppMotion = { entrance: "rise", speed: "normal", opening: "pulse", bannerSeconds: 6, celebrate: "confetti" };

export function defaultSettings(): AppSettings {
  return {
    sections: SECTION_TYPES.map(({ type, title }) => ({ type, title, visible: type !== "links" })),
    motion: { ...DEFAULT_MOTION },
    links: [],
  };
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/**
 * Makes any stored or received settings safe to draw. Unknown sections (from a
 * newer server) are dropped and missing ones are added hidden, so an old app
 * and a new server keep working together.
 */
export function normalizeSettings(value: unknown): AppSettings {
  const raw = record(value);
  if (!Array.isArray(raw.sections)) return defaultSettings();
  const seen = new Set<string>();
  const sections: AppSection[] = [];
  for (const item of raw.sections) {
    const row = record(item);
    const known = SECTION_TYPES.find((s) => s.type === row.type);
    if (!known || seen.has(known.type)) continue;
    seen.add(known.type);
    sections.push({
      type: known.type,
      visible: row.visible !== false,
      title: typeof row.title === "string" ? row.title.trim().slice(0, 40) : known.title,
    });
  }
  for (const known of SECTION_TYPES) {
    if (!seen.has(known.type)) sections.push({ type: known.type, visible: false, title: known.title });
  }
  const m = record(raw.motion);
  const animation = (v: unknown, fallback: string | null) =>
    v === null ? null : typeof v === "string" && isAnimationRef(v) ? v : fallback;
  const motion: AppMotion = {
    entrance: ENTRANCES.find((e) => e === m.entrance) ?? DEFAULT_MOTION.entrance,
    speed: SPEEDS.find((s) => s === m.speed) ?? DEFAULT_MOTION.speed,
    opening: animation(m.opening, DEFAULT_MOTION.opening),
    celebrate: animation(m.celebrate, DEFAULT_MOTION.celebrate),
    bannerSeconds: typeof m.bannerSeconds === "number" && Number.isInteger(m.bannerSeconds) && m.bannerSeconds >= 0 && m.bannerSeconds <= 30
      ? m.bannerSeconds : DEFAULT_MOTION.bannerSeconds,
  };
  const links = (Array.isArray(raw.links) ? raw.links : []).flatMap((item): AppLink[] => {
    const row = record(item);
    const label = typeof row.label === "string" ? row.label.trim().slice(0, 24) : "";
    if (!label || typeof row.url !== "string" || !isLinkUrl(row.url)) return [];
    return [{ label, url: row.url, icon: LINK_ICONS.find((i) => i === row.icon) ?? "link" }];
  }).slice(0, 8);
  return { sections, motion, links };
}

// ---------- What the app receives ----------

export interface AppBanner {
  id: string; title: string; body: string | null; imageRef: string | null; background: string; animationRef: string | null;
  buttonLabel: string | null; buttonTarget: string | null; startsAt: string; endsAt: string | null;
}
export interface AppEvent {
  id: string; title: string; description: string | null; venue: string | null; imageRef: string | null; background: string;
  animationRef: string | null; startsAt: string; endsAt: string; repliesOpen: boolean; status: "published" | "cancelled";
}
export interface AppBrand { name: string; shortName: string; tagline: string; logoDataUrl: string | null; palette: string[] }
export interface AppContent {
  settings: AppSettings; banners: AppBanner[]; events: AppEvent[];
  announcements: { id: string; title: string; body: string; publishAt: string; expiresAt: string | null }[];
}
export interface AppPersonal {
  student: { id: string; code: string; firstName: string; lastName: string; phone: string | null; email: string | null; accessStatus: string };
  branch: { name: string; timeZone: string; currency: string };
  enrolments: { id: string; plan: string; startDate: string; endDate: string; status: string }[];
  invoices: { id: string; number: string; status: string; issueDate: string; dueDate: string | null; totalMinor: number; dueMinor: number; currency: string }[];
  batches: { id: string; name: string; style: string; color: string | null; level: string | null; weekdays: number[]; startTime: string; durationMinutes: number; room: string | null; instructor: string | null }[];
  classes: { id: string; name: string; startsAt: string; endsAt: string; status: string; room: string | null; mode: string; meetingUrl: string | null; instructor: string | null; booking: string | null }[];
  attendance: string[];
  replies: Record<string, boolean>;
}
export interface SyncPart<T> { hash: string; data: T }
export interface SyncResponse {
  serverTime: string;
  brand?: SyncPart<AppBrand>;
  content?: SyncPart<AppContent>;
  me?: SyncPart<AppPersonal>;
}
