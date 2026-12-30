/**
 * What the live room server (worker/meeting-room.mjs) sends and accepts, and the few
 * facts about live classes that the API, the portal and the student app share.
 */
export const MEETING_FORMATS = [
  { key: "class", label: "Class", hint: "Students see and hear the instructor. The instructor sees every student who turns the camera on. Best for teaching, and uses the least data." },
  { key: "meeting", label: "Meeting", hint: "Everyone can see and hear everyone. For one to one sessions, parent meetings and small groups." },
  { key: "broadcast", label: "Broadcast", hint: "Only hosts are seen and heard. For announcements, shows and big groups." },
] as const;
export type MeetingFormat = (typeof MEETING_FORMATS)[number]["key"];

export const MEETING_ACCESS = [
  { key: "invited", label: "Only invited students", hint: "Anyone else who opens the link waits until you admit them." },
  { key: "everyone", label: "Every student of this branch", hint: "All students see it in their app and walk straight in." },
] as const;
export type MeetingAccess = (typeof MEETING_ACCESS)[number]["key"];

/** `gbPerHour` is what one person watching one full-size video uses, sound included. */
export const MEETING_QUALITY = [
  { key: "saver", label: "Data saver (360p)", height: 360, gbPerHour: 0.25 },
  { key: "standard", label: "Standard (720p)", height: 720, gbPerHour: 0.7 },
  { key: "high", label: "Full HD (1080p)", height: 1080, gbPerHour: 1.15 },
] as const;
export type MeetingQuality = (typeof MEETING_QUALITY)[number]["key"];

export const REMIND_CHOICES = [0, 5, 10, 15, 30, 60, 120, 1440] as const;
/** Cloudflare's free streaming per month, for the whole account. */
export const FREE_BYTES = 1_000_000_000_000;
/** The doors open this long before the start. */
export const EARLY_MINUTES = 15;

export const REACTIONS = ["👏", "❤️", "🔥", "😂", "🎉", "👍"] as const;
export type Kind = "mic" | "cam" | "screen" | "sound";
/** What a student may switch on. Sharing a screen brings its sound with it. */
export type Right = "mic" | "cam" | "screen" | "chat";
export type Rights = Record<Right, boolean>;

export interface Person {
  id: string;
  name: string;
  host: boolean;
  /** Waiting to be let in; only hosts are told about these. */
  waiting: boolean;
  /** When the hand went up, or 0. */
  hand: number;
  /** The microphone is open. */
  mic: boolean;
  /** What others can ask for now, with the picture sizes on offer. */
  tracks: Partial<Record<Kind, { v: string; layers: string[] }>>;
  /** What this person may do, when that differs from the room. */
  may: Partial<Rights>;
}
export interface RoomInfo {
  title: string;
  format: MeetingFormat;
  quality: MeetingQuality;
  may: Rights;
  locked: boolean;
  /** Shown large to everyone. */
  spotlight: string | null;
  /** Who is saving a recording. */
  recording: string | null;
  startedAt: number;
}
export interface RoomMessage { seq: number; from: string; name: string; host: boolean; text: string; at: number }

/** What the API answers when someone opens a meeting. */
export interface MeetingTicket {
  ticket: string;
  meeting: { id: string; title: string; format: MeetingFormat; quality: MeetingQuality; startsAt: string; endsAt: string };
  host: boolean;
  record: boolean;
}

/** Whether `viewer` may be shown this. The server uses the same rule (`mayWatch`). */
export function mayWatch(room: RoomInfo, viewer: { host: boolean }, person: { id: string; host: boolean }, kind: Kind): boolean {
  return viewer.host || person.host || room.spotlight === person.id || kind !== "cam" || room.format === "meeting";
}
export function mayUse(room: RoomInfo, person: Pick<Person, "host" | "may">, right: Right): boolean {
  return person.host || (person.may[right] ?? room.may[right]);
}
