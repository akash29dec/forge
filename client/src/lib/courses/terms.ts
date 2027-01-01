/**
 * What a course costs, how long it lasts, its settings and what a subchapter can
 * hold. The admin portal, the server and the student app all read these here, so
 * the price a student sees is the price the server charges.
 */
import { MIN_ONLINE_MINOR, type CouponTerms } from "./shared";

// ---------- Validity and prices ----------

export const PRICE_MODES = [
  { key: "single", label: "Single validity", hint: "Course will expire after a fixed period of time for all students based on their purchase date." },
  { key: "multiple", label: "Multiple validity", hint: "Students will have an option to choose from multiple pricing plans during purchase" },
  { key: "lifetime", label: "Lifetime validity", hint: "Course will never expire for students" },
  { key: "expiry", label: "Course expiry date", hint: "Course will expire for all students after your selected course expiry date" },
] as const;
export type PriceMode = (typeof PRICE_MODES)[number]["key"];

export const VALIDITY_UNITS = [
  { key: "day", label: "Day(s)", one: "day", max: 3650 },
  { key: "month", label: "Month(s)", one: "month", max: 120 },
  { key: "year", label: "Year(s)", one: "year", max: 10 },
] as const;
export type ValidityUnit = (typeof VALIDITY_UNITS)[number]["key"];

export interface Plan {
  id: string;
  /** NULL with lifetime and expiry-date courses. */
  count: number | null; unit: ValidityUnit | null;
  priceMinor: number; discountMinor: number;
}
export const MAX_PLANS = 10;
export const planPrice = (plan: Pick<Plan, "priceMinor" | "discountMinor">) => Math.max(0, plan.priceMinor - plan.discountMinor);

/** What was bought: a length of time, a last day, or (empty) for good. */
export interface Validity { count?: number; unit?: ValidityUnit; until?: string }

export function validityText(validity: Validity): string {
  if (validity.until) return `Until ${new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${validity.until}T00:00:00Z`))}`;
  const unit = VALIDITY_UNITS.find((u) => u.key === validity.unit);
  return validity.count && unit ? `${validity.count} ${unit.one}${validity.count === 1 ? "" : "s"}` : "Lifetime";
}
export const planValidity = (plan: Plan, expiresOn: string | null): Validity =>
  expiresOn ? { until: expiresOn } : plan.count && plan.unit ? { count: plan.count, unit: plan.unit } : {};

interface Priced { priceMode: PriceMode | null; plans: Plan[] | null; priceMinor: number; accessDays: number | null }
/** Courses saved before pricing plans have only one price and a number of days. */
export function plansOf(course: Priced): { priceMode: PriceMode; plans: Plan[] } {
  if (course.plans?.length && course.priceMode) return { priceMode: course.priceMode, plans: course.plans };
  const days = course.accessDays;
  return {
    priceMode: days ? "single" : "lifetime",
    plans: [{ id: "pln_standard", count: days, unit: days ? "day" : null, priceMinor: course.priceMinor, discountMinor: 0 }],
  };
}

// ---------- Settings ----------

export interface CourseOptions {
  /** The payment charge: paid by the academy, or added to the student's total. */
  handling: { academyPays: boolean; percent: number };
  tax: { on: boolean; percent: number; inclusive: boolean };
  /** Printed material posted to the student. */
  shipping: { on: boolean; days: number };
  offlineVideos: boolean;
  /** Android app and Home Screen app. view: read only; device: save to the phone; app: keep inside the app. */
  pdfApp: "view" | "device" | "app";
  /** In a browser. */
  pdfWeb: "off" | "view" | "download";
  live: boolean;
  /** A group chat that everyone with the course is in. */
  chat: boolean;
  webVideos: boolean;
  restrict: { on: boolean; maxViews: number | null; maxMinutes: number | null };
  certificate: { on: boolean; percent: number; title: string; signer: string };
}

export const DEFAULT_OPTIONS: CourseOptions = {
  handling: { academyPays: false, percent: 0 },
  tax: { on: false, percent: 18, inclusive: false },
  shipping: { on: false, days: 7 },
  offlineVideos: true,
  pdfApp: "view",
  pdfWeb: "off",
  live: false,
  chat: true,
  webVideos: true,
  restrict: { on: false, maxViews: null, maxMinutes: null },
  certificate: { on: false, percent: 90, title: "Certificate of completion", signer: "" },
};
export const DELIVERY_DAYS = [7, 10, 12] as const;

const group = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {});
const flag = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);
const within = <T extends number | null>(value: unknown, min: number, max: number, fallback: T, whole = true): number | T => {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const clean = whole ? Math.round(value) : Math.round(value * 100) / 100;
  return clean < min || clean > max ? fallback : clean;
};
const one = <T extends string>(value: unknown, values: readonly T[], fallback: T): T => (values.includes(value as T) ? value as T : fallback);
const words = (value: unknown, limit: number, fallback: string) => (typeof value === "string" ? value.trim().slice(0, limit) : fallback);

/** Whatever is stored or sent, made into complete settings. Anything out of range falls back. */
export function readOptions(raw: unknown): CourseOptions {
  const o = group(raw);
  const handling = group(o.handling), tax = group(o.tax), shipping = group(o.shipping), restrict = group(o.restrict), certificate = group(o.certificate);
  const d = DEFAULT_OPTIONS;
  return {
    handling: { academyPays: flag(handling.academyPays, d.handling.academyPays), percent: within(handling.percent, 0, 10, d.handling.percent, false) },
    tax: { on: flag(tax.on, d.tax.on), percent: within(tax.percent, 0, 50, d.tax.percent, false), inclusive: flag(tax.inclusive, d.tax.inclusive) },
    shipping: { on: flag(shipping.on, d.shipping.on), days: within(shipping.days, 1, 90, d.shipping.days) },
    offlineVideos: flag(o.offlineVideos, d.offlineVideos),
    pdfApp: one(o.pdfApp, ["view", "device", "app"], d.pdfApp),
    pdfWeb: one(o.pdfWeb, ["off", "view", "download"], d.pdfWeb),
    live: flag(o.live, d.live),
    chat: flag(o.chat, d.chat),
    webVideos: flag(o.webVideos, d.webVideos),
    restrict: { on: flag(restrict.on, d.restrict.on), maxViews: within(restrict.maxViews, 1, 1000, null), maxMinutes: within(restrict.maxMinutes, 1, 60_000, null) },
    certificate: {
      on: flag(certificate.on, d.certificate.on), percent: within(certificate.percent, 1, 100, d.certificate.percent),
      title: words(certificate.title, 80, d.certificate.title) || d.certificate.title, signer: words(certificate.signer, 80, d.certificate.signer),
    },
  };
}
/** Saved copies would get round a view limit, so a limited course cannot be saved. */
export const canSaveVideos = (options: CourseOptions) => options.offlineVideos && !options.restrict.on;

// ---------- What the student pays ----------

export interface Charges {
  /** The plan's price. */
  listMinor: number;
  /** Taken off by the coupon. */
  discountMinor: number;
  /** The price after the coupon. */
  baseMinor: number;
  /** Tax added on top, or (inclusive) the tax already inside the price. */
  taxMinor: number; taxPercent: number; taxInclusive: boolean;
  feeMinor: number;
  totalMinor: number;
}

export function charges(listMinor: number, coupon: CouponTerms | null, options: CourseOptions): Charges {
  const off = coupon?.percentOff ? Math.round((listMinor * coupon.percentOff) / 100) : coupon?.amountOffMinor ?? 0;
  const left = Math.max(0, listMinor - off);
  // Too little to pay online counts as free.
  const baseMinor = left < MIN_ONLINE_MINOR ? 0 : left;
  const taxPercent = options.tax.on ? options.tax.percent : 0;
  const taxInclusive = options.tax.inclusive;
  const taxMinor = !taxPercent ? 0 : taxInclusive ? baseMinor - Math.round((baseMinor * 100) / (100 + taxPercent)) : Math.round((baseMinor * taxPercent) / 100);
  const withTax = baseMinor + (taxInclusive ? 0 : taxMinor);
  const feeMinor = options.handling.academyPays ? 0 : Math.round((withTax * options.handling.percent) / 100);
  return { listMinor, discountMinor: listMinor - baseMinor, baseMinor, taxMinor, taxPercent, taxInclusive, feeMinor, totalMinor: withTax + feeMinor };
}

// ---------- What a subchapter holds, besides its video ----------

export const ITEM_TYPES = [
  { key: "text", label: "Notes", add: "Notes" },
  { key: "pdf", label: "PDF", add: "PDF" },
  { key: "link", label: "Link", add: "Link" },
  { key: "image", label: "Picture", add: "Picture" },
  { key: "zip", label: "Zip file", add: "Zip file" },
  { key: "quiz", label: "Online quiz", add: "Quiz" },
  { key: "test", label: "Test", add: "Test" },
  { key: "live", label: "Live class", add: "Live class" },
] as const;
export type ItemType = (typeof ITEM_TYPES)[number]["key"];
export const isFileItem = (type: ItemType) => type === "pdf" || type === "zip" || type === "image";

export interface Question { q: string; options: string[]; answer: number }
export interface LessonItem {
  id: string; type: ItemType; title: string;
  /** text */
  body?: string;
  /** link, and a live class held elsewhere */
  url?: string;
  /** pdf, zip, image */
  fileId?: string; bytes?: number; mime?: string;
  /** quiz, test */
  questions?: Question[]; passPercent?: number; minutes?: number | null; attempts?: number | null;
  /** live */
  meetingId?: string | null; startsAt?: string | null;
  /** A class held in this app: its recording becomes a lesson of the course. */
  saveRecording?: boolean;
}
export const MAX_ITEMS = 20;
export const MAX_QUESTIONS = 40;
export const FILE_LIMITS: Record<"pdf" | "zip" | "image", { bytes: number; mimes: string[]; accept: string }> = {
  pdf: { bytes: 50_000_000, mimes: ["application/pdf"], accept: "application/pdf,.pdf" },
  zip: { bytes: 100_000_000, mimes: ["application/zip"], accept: ".zip,application/zip" },
  image: { bytes: 10_000_000, mimes: ["image/webp", "image/jpeg", "image/png"], accept: "image/*" },
};
export const FILE_PIECE_BYTES = 4_000_000;

export interface CategoryPair { category: string; subcategory: string | null }
export const categoryText = (pair: CategoryPair) => (pair.subcategory ? `${pair.category}: ${pair.subcategory}` : pair.category);
export const MAX_CATEGORIES = 10;

export interface Address { name: string; phone: string; line1: string; line2: string; city: string; state: string; pincode: string }
export const addressText = (a: Address) => [a.name, a.line1, a.line2, a.city, `${a.state} ${a.pincode}`.trim(), a.phone].filter(Boolean).join(", ");

export const VISIBILITY = [
  { key: "public", label: "Public", hint: "Every student sees it and can buy it." },
  { key: "selected", label: "Only some students or batches", hint: "Only the students and batches you choose see it and can buy it." },
  { key: "private", label: "Private", hint: "No student sees it until you give it to them from the course's Students page." },
] as const;
export type Visibility = (typeof VISIBILITY)[number]["key"];
export interface Audience { batches: string[]; members: string[] }
