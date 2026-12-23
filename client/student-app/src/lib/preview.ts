import type { AppBrand, AppContent, AppPersonal, ThemeChoice } from "@/lib/student-app/config";
import { normalizeSettings } from "@/lib/student-app/config";
import { keepFiles } from "./files";
import { markPreview } from "./mode";
import { setState } from "./store";

/** Message the App designer page sends whenever the admin changes something. */
export interface PreviewMessage { type: "forge-preview"; brand: AppBrand; content: AppContent; theme: ThemeChoice | null }

/** Draws unsaved designs with a made-up student. Reads and writes nothing on the phone or server. */
export function startPreview() {
  markPreview();
  keepFiles(false);
  window.addEventListener("message", (event: MessageEvent<PreviewMessage>) => {
    if (event.origin !== location.origin || event.source !== window.parent || event.data?.type !== "forge-preview") return;
    const { brand, content, theme } = event.data;
    setState({ phase: "ready", online: true, theme, brand, content: { ...content, settings: normalizeSettings(content.settings) }, me: sampleStudent() });
  });
  window.parent.postMessage({ type: "forge-preview-ready" }, location.origin);
}

function sampleStudent(): AppPersonal {
  const at = (days: number, hour: number, minute = 0) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    date.setHours(hour, minute, 0, 0);
    return date.toISOString();
  };
  const day = (offset: number) => at(offset, 12).slice(0, 10);
  const lesson = (id: string, days: number, name: string, hour: number, room: string) => ({
    id, name, room, startsAt: at(days, hour), endsAt: at(days, hour + 1), status: "scheduled", mode: "in_person", meetingUrl: null,
    instructor: "Meera Nair", booking: null,
  });
  return {
    student: { id: "preview", code: "M-000123", firstName: "Anaya", lastName: "Rao", phone: null, email: "student@example.com", accessStatus: "active" },
    branch: { name: "Main studio", timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, currency: "INR" },
    enrolments: [{ id: "e1", plan: "Monthly Kathak", startDate: day(-20), endDate: day(10), status: "active", totalMinor: 250000, paidMinor: 150000, currency: "INR" }],
    invoices: [{ id: "i1", number: "INV-0042", status: "open", issueDate: day(-2), dueDate: day(5), totalMinor: 250000, dueMinor: 100000, currency: "INR" }],
    batches: [{ id: "b1", name: "Kathak Juniors", style: "Kathak", color: "#C81E5A", level: "Beginner", weekdays: [2, 4, 6], startTime: "17:30", durationMinutes: 60, room: "Studio A", instructor: "Meera Nair" }],
    classes: [lesson("c1", 1, "Kathak Juniors", 17, "Studio A"), lesson("c2", 3, "Hip-hop Teens", 18, "Studio B"), lesson("c3", 4, "Kathak Juniors", 17, "Studio A")],
    attendance: [1, 3, 5, 8, 10].map((n) => day(-n)),
    replies: {},
  };
}
