"use client";

import { useMemo } from "react";
import { demoCourses } from "@/demo/courses";
import { useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import { put, type Uploaded, type UploadOptions } from "@/lib/student-app/admin-api";
import type { PieceLinks, VideoTicket } from "./shared";
import type { Address, Audience, CategoryPair, CourseOptions, LessonItem, Plan, PriceMode, Visibility } from "./terms";
import type { UploadApi, UploadedVideo } from "./upload";

/** Data access for the Courses page (server or demo mode). */
export interface CourseInput {
  title: string; summary: string | null; imageRef: string | null; background: string; status: "draft" | "published";
  categories: CategoryPair[]; priceMode: PriceMode; plans: Omit<Plan, "id">[] | Plan[]; expiresOn: string | null; options: CourseOptions;
  featured: boolean; isNew: boolean; visibility: Visibility; audience: Audience; faculty: string[];
}
export interface AdminCourse extends Omit<CourseInput, "plans"> {
  id: string; plans: Plan[]; priceMinor: number; accessDays: number | null; currency: string; version: number;
  lessonCount: number; seconds: number; studentCount: number; soldMinor: number;
}
export type FullCourse = AdminCourse & { lessons: AdminLesson[]; audienceNames: { id: string; name: string }[] };
export interface LessonInput { title: string; section: string | null; notes: string | null; preview: boolean; videoId: string | null; items: LessonItem[] }
export interface AdminLesson extends LessonInput { id: string; courseId: string; version: number; seconds: number | null; bytes: number | null; hd: boolean | null }
export interface CouponInput {
  code: string; name: string | null; visible: boolean; scope: "all" | "specific"; courseIds: string[]; batchIds: string[]; percentOff: number | null; amountOffMinor: number | null;
  startsAt: string; endsAt: string | null; maxUses: number | null; perStudent: number; minPriceMinor: number; active: boolean;
}
export interface AdminCoupon extends CouponInput { id: string; version: number; uses: number; createdAt: string; createdBy: string | null }
export interface CouponUse {
  orderId: string; memberId: string; name: string; memberCode: string; course: string; listMinor: number; baseMinor: number; paidMinor: number;
  currency: string; source: "online" | "desk" | "free"; usedAt: string;
}
export type CouponDetail = AdminCoupon & { usage: CouponUse[]; assigned: { id: string; title: string }[] };
export interface CourseStudent {
  memberId: string; name: string; memberCode: string; startsAt: string; endsAt: string | null; source: "online" | "desk" | "free" | null;
  amountMinor: number | null; currency: string | null; invoiceId: string | null; couponCode: string | null; lessonsDone: number;
  address: Address | null; shippedAt: string | null; lastDoneAt: string | null; attempts: number; passed: number; liveAttended: number;
}
export interface GiveInput { memberId: string; how: "free" | "invoice"; couponCode: string | null; planId: string | null }
export interface CourseList { items: AdminCourse[]; categories: { category: string; subcategory: string }[]; uploadsReady: boolean }
export interface CourseChoices {
  batches: { id: string; name: string }[]; instructors: { id: string; name: string }[]; liveClasses: { id: string; title: string; startsAt: string }[];
}
export interface Certificate { number: string; issuedAt: string; memberId: string; name: string; memberCode: string }
type Row = { id: string; version: number };

export function useCoursesApi() {
  const { apiFetch } = useSession();
  const demo = isDemoMode();
  return useMemo(() => {
    if (demo) return demoCourses;
    const read = async <T,>(path: string) => (await apiFetch<T>(`/api/v1/courses${path}`, { fresh: true })).data;
    const write = async <T,>(method: string, path: string, body?: unknown, version?: number) =>
      (await apiFetch<T>(`/api/v1/courses${path}`, { method, body, ifMatch: version })).data;
    const video: UploadApi = {
      start: (input) => write("POST", "/videos", input),
      links: (videoId, from) => write<PieceLinks>("POST", `/videos/${videoId}/links`, { from }),
      finish: (videoId, input) => write<UploadedVideo>("POST", `/videos/${videoId}/finish`, input),
      drop: (videoId) => write("DELETE", `/videos/${videoId}`),
    };
    return {
      demo: false,
      list: () => read<CourseList>(""),
      choices: () => read<CourseChoices>("/options"),
      get: (id: string) => read<FullCourse>(`/${id}`),
      save: (input: Partial<CourseInput>, existing?: Row) =>
        existing ? write<Row>("PATCH", `/${existing.id}`, input, existing.version) : write<Row>("POST", "", input),
      remove: (id: string) => write<unknown>("DELETE", `/${id}`),
      order: (ids: string[]) => write<unknown>("PUT", "/order", { ids }),
      saveLesson: (courseId: string, input: Partial<LessonInput>, existing?: Row) =>
        existing ? write<Row>("PATCH", `/lessons/${existing.id}`, input, existing.version) : write<Row>("POST", `/${courseId}/lessons`, input),
      removeLesson: (id: string) => write<unknown>("DELETE", `/lessons/${id}`),
      orderLessons: (courseId: string, ids: string[]) => write<unknown>("PUT", `/${courseId}/order`, { ids }),
      renameChapter: (courseId: string, from: string | null, to: string) => write<unknown>("PUT", `/${courseId}/chapters`, { from, to }),
      coupons: async () => (await read<{ items: AdminCoupon[] }>("/coupons")).items,
      coupon: (id: string) => read<CouponDetail>(`/coupons/${id}`),
      saveCoupon: (input: Partial<CouponInput>, existing?: Row) =>
        existing ? write<Row>("PATCH", `/coupons/${existing.id}`, input, existing.version) : write<Row>("POST", "/coupons", input),
      removeCoupon: (id: string) => write<unknown>("DELETE", `/coupons/${id}`),
      students: async (courseId: string) => (await read<{ items: CourseStudent[] }>(`/${courseId}/students`)).items,
      give: (courseId: string, input: GiveInput) => write<{ amountMinor: number; invoiceNumber: string | null }>("POST", `/${courseId}/students`, input),
      take: (courseId: string, memberId: string) => write<unknown>("POST", `/${courseId}/students/${memberId}/remove`, {}),
      shipped: (courseId: string, memberId: string, shipped: boolean) => write<unknown>("POST", `/${courseId}/students/${memberId}/shipped`, { shipped }),
      certificates: async (courseId: string) => (await read<{ items: Certificate[] }>(`/${courseId}/certificates`)).items,
      watch: (videoId: string) => read<VideoTicket>(`/videos/${videoId}`),
      watchMore: (videoId: string, from: number) => read<PieceLinks>(`/videos/${videoId}?from=${from}`),
      video,
      async upload(file: Blob, options: UploadOptions = {}): Promise<Uploaded> {
        const ticket = await write<Uploaded & { uploadUrl: string; contentType: string }>("POST", "/media", { contentType: file.type, size: file.size });
        await put(ticket.uploadUrl, ticket.contentType, file, options);
        return { ref: ticket.ref, storage: ticket.storage };
      },
    };
  }, [apiFetch, demo]);
}
export type CoursesApi = ReturnType<typeof useCoursesApi>;
