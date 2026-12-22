"use client";

import { useMemo } from "react";
import { useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import { demoStudentApp } from "@/demo/student-app";
import type { AppBanner, AppEvent, AppSettings } from "./config";

/** Data access for the App designer page (server or demo mode). */
export type Audience = "all" | "batch" | "style";
export type BannerInput = Omit<AppBanner, "id"> & { audience: Audience; audienceId: string | null; sortOrder: number; status: "draft" | "published" };
export type AdminBanner = BannerInput & { id: string; version: number };
export type EventInput = Omit<AppEvent, "id" | "status"> & { audience: Audience; audienceId: string | null; status: "draft" | "published" | "cancelled" };
export type AdminEvent = EventInput & { id: string; version: number; goingCount: number };
export interface AdminContent {
  settings: AppSettings & { version: number };
  banners: AdminBanner[];
  events: AdminEvent[];
  uploadsReady: boolean;
}
export interface EventReply { memberId: string; memberCode: string; firstName: string; lastName: string; going: boolean; updatedAt: string }

export function useStudentAppApi() {
  const { apiFetch } = useSession();
  const demo = isDemoMode();
  return useMemo(() => {
    if (demo) return demoStudentApp;
    const write = async <T,>(method: string, path: string, body?: unknown, version?: number) =>
      (await apiFetch<T>(`/api/v1/app${path}`, { method, body, ifMatch: version })).data;
    return {
      load: async () => (await apiFetch<AdminContent>("/api/v1/app/content", { fresh: true })).data,
      saveSettings: (settings: AppSettings, version: number) => write<AppSettings & { version: number }>("PUT", "/settings", settings, version),
      saveBanner: (input: Partial<BannerInput>, existing?: { id: string; version: number }) =>
        existing ? write<AdminBanner>("PATCH", `/banners/${existing.id}`, input, existing.version) : write<AdminBanner>("POST", "/banners", input),
      deleteBanner: (id: string) => write<unknown>("DELETE", `/banners/${id}`),
      saveEvent: (input: Partial<EventInput>, existing?: { id: string; version: number }) =>
        existing ? write<AdminEvent>("PATCH", `/events/${existing.id}`, input, existing.version) : write<AdminEvent>("POST", "/events", input),
      deleteEvent: (id: string) => write<unknown>("DELETE", `/events/${id}`),
      replies: async (id: string) => (await apiFetch<{ items: EventReply[] }>(`/api/v1/app/events/${id}/replies`, { fresh: true })).data.items,
      /** Sends a file straight to R2 and returns the reference to save. */
      async upload(file: Blob): Promise<string> {
        const ticket = await write<{ ref: string; uploadUrl: string; contentType: string }>("POST", "/media", { contentType: file.type, size: file.size });
        const response = await fetch(ticket.uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": ticket.contentType } })
          .catch(() => null);
        if (!response?.ok) throw new Error("The file could not be uploaded. Check the storage bucket's CORS rule in docs/STUDENT_APP.md.");
        return ticket.ref;
      },
    };
  }, [apiFetch, demo]);
}
export type StudentAppApi = ReturnType<typeof useStudentAppApi>;

// ---------- Files ----------

const MAX_PICTURE_BYTES = 600_000;

/** Shrinks a photo in the browser (longest side 1280 px, WebP) before it is uploaded. */
export async function shrinkPicture(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => { throw new Error("This file could not be read as a picture."); });
    for (const [edge, quality] of [[1280, 0.82], [1080, 0.72], [800, 0.65]] as const) {
      const scale = Math.min(1, edge / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Pictures cannot be prepared in this browser.");
      context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", quality));
      // Browsers without WebP encoding answer with PNG, which the server also accepts when small enough.
      if (blob && blob.size <= MAX_PICTURE_BYTES) return blob;
    }
  } finally {
    URL.revokeObjectURL(url);
  }
  throw new Error("This picture is too detailed. Try a smaller one.");
}

/** Lottie files keep their bytes; only the type is made explicit, because browsers do not know .lottie. */
export async function readAnimation(file: File): Promise<Blob> {
  if (file.size > 500_000) throw new Error("Keep the animation under 500 KB.");
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  if (head[0] === 0x50 && head[1] === 0x4b) return new Blob([file], { type: "application/zip" });
  try {
    const data = JSON.parse(await file.text()) as { layers?: unknown };
    if (Array.isArray(data.layers)) return new Blob([file], { type: "application/json" });
  } catch {
    // Not JSON: fall through to the message below.
  }
  throw new Error("Choose a .lottie or Lottie .json file.");
}

// ---------- Dates in the branch's time zone ----------

function wallTime(date: Date, zone: string): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(date).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** An instant as the value of a datetime-local field, in the branch's time zone. */
export const toField = (iso: string | null, zone: string) => (iso ? wallTime(new Date(iso), zone) : "");

export function fromField(value: string, zone: string): string {
  const wanted = Date.parse(`${value}:00Z`);
  let guess = wanted;
  // Two passes settle the offset, also around a clock change.
  for (let i = 0; i < 2; i += 1) guess += wanted - Date.parse(`${wallTime(new Date(guess), zone)}:00Z`);
  return new Date(guess).toISOString();
}
