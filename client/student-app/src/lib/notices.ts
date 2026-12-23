import type { AppContent } from "@/lib/student-app/config";

/** Which announcement this phone has already shown, for the dot on the bell. */
const KEY = "forge.student.seen-notice";

export const newestNotice = (items: AppContent["announcements"]) => Math.max(0, ...items.map((a) => Date.parse(a.publishAt)));
export function seenNotice(): number {
  try { return Number(localStorage.getItem(KEY)) || 0; } catch { return 0; }
}
export function saveSeenNotice(at: number) {
  try { localStorage.setItem(KEY, String(at)); } catch { /* private window */ }
}
