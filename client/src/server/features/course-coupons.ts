import "server-only";
import { boolean as bool, choice, instant, integer, json, optional, queryKeys, string, type Data } from "../api/input";
import { conflict, invalid, missing } from "../api/problem";
import { created, etag, identify, matchVersion, type Context } from "../api/context";
import { id } from "../platform/crypto";
import { audit } from "../services/audit";
import { cleanCode, COUPON_CODE } from "../../lib/courses/shared";

/* Coupons for courses. Using one is in course-sales.ts. */

interface Coupon {
  id: string; code: string; name: string | null; courseId: string | null; scope: "all" | "specific"; courseIds: string[]; batchIds: string[]; visible: boolean;
  percentOff: number | null; amountOffMinor: number | null; startsAt: Date; endsAt: Date | null; maxUses: number | null; perStudent: number; minPriceMinor: number;
  active: boolean; version: number;
}
const couponFields = `k.id,k.code,k.name,k.course_id AS "courseId",k.scope,k.course_ids AS "courseIds",k.batch_ids AS "batchIds",k.visible,
  k.percent_off AS "percentOff",k.amount_off_minor::float8 AS "amountOffMinor",k.starts_at AS "startsAt",k.ends_at AS "endsAt",k.max_uses AS "maxUses",
  k.per_student AS "perStudent",k.min_price_minor::float8 AS "minPriceMinor",k.active,k.version,k.created_at AS "createdAt",
  (SELECT u.display_name FROM forge.users u WHERE u.id=k.created_by) AS "createdBy",
  (SELECT count(*)::int FROM forge.course_orders WHERE coupon_id=k.id AND status='completed') AS uses`;

/** Coupons made before courses could be picked in a list name one course in course_id. */
export const couponCourses = <T extends { courseId: string | null; scope: string; courseIds: string[] }>(row: T): T =>
  (row.courseId ? { ...row, scope: "specific", courseIds: [row.courseId] } : row);

export async function listCoupons(context: Context) {
  queryKeys(context, []);
  const rows = await context.db.rows<Coupon>(`SELECT ${couponFields} FROM forge.course_coupons k WHERE k.branch_id=$1 ORDER BY k.active DESC,k.created_at DESC LIMIT 200`, [identify(context).branchId]);
  return { items: rows.map(couponCourses) };
}

/** One coupon with who used it. */
export async function readCoupon(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  const row = await context.db.one<Coupon>(`SELECT ${couponFields} FROM forge.course_coupons k WHERE k.id=$1 AND k.branch_id=$2`, [context.params.id, a.branchId]);
  if (!row) missing("Coupon not found.");
  const coupon = couponCourses(row);
  const usage = await context.db.rows(`
    SELECT o.id AS "orderId",o.member_id AS "memberId",trim(m.first_name||' '||m.last_name) AS name,m.member_code AS "memberCode",c.title AS course,
      o.list_minor::float8 AS "listMinor",coalesce(o.base_minor,o.amount_minor)::float8 AS "baseMinor",o.amount_minor::float8 AS "paidMinor",o.currency,o.source,o.created_at AS "usedAt"
    FROM forge.course_orders o JOIN forge.members m ON m.id=o.member_id JOIN forge.courses c ON c.id=o.course_id
    WHERE o.coupon_id=$1 AND o.branch_id=$2 AND o.status='completed' ORDER BY o.created_at DESC,o.id LIMIT 300
  `, [coupon.id, a.branchId]);
  const assigned = await context.db.rows<{ id: string; title: string }>(`
    SELECT id,title FROM forge.courses WHERE branch_id=$1 AND ($2::bool OR id=ANY($3::text[])) AND price_minor>=$4 ORDER BY sort_order,created_at DESC
  `, [a.branchId, coupon.scope === "all", coupon.courseIds, coupon.minPriceMinor]);
  etag(context, coupon.version);
  return { ...coupon, usage, assigned };
}

async function idList(context: Context, raw: unknown, table: "courses" | "batches", what: string): Promise<string[]> {
  if (!Array.isArray(raw) || raw.length > 60) invalid(`Choose up to 60 ${what}.`);
  const ids = [...new Set(raw.map((value) => string(value, what, 64)))];
  if (ids.length) {
    const found = await context.db.rows(`SELECT id FROM forge.${table} WHERE branch_id=$1 AND id=ANY($2::text[])`, [identify(context).branchId, ids]);
    if (found.length !== ids.length) missing(table === "courses" ? "Course not found." : "Batch not found.");
  }
  return ids;
}

export async function writeCoupon(context: Context, isUpdate: boolean) {
  const a = identify(context);
  const body: Data = await json(context, 16_384);
  return context.db.transaction(async () => {
    const row = isUpdate ? await context.db.one<Coupon>(`SELECT ${couponFields} FROM forge.course_coupons k WHERE k.id=$1 AND k.branch_id=$2 FOR UPDATE OF k`, [context.params.id, a.branchId]) : undefined;
    if (isUpdate && !row) missing("Coupon not found.");
    const existing = row ? couponCourses(row) : undefined;
    if (existing) matchVersion(context, existing.version);
    const pick = <K extends keyof Coupon>(key: K, parse: (value: unknown) => Coupon[K], fallback: Coupon[K]): Coupon[K] =>
      body[key] === undefined ? existing?.[key] ?? fallback : parse(body[key]);
    // One course, as older screens send it.
    if (body.courseId !== undefined && body.scope === undefined) {
      body.scope = body.courseId ? "specific" : "all";
      body.courseIds = body.courseId ? [body.courseId] : [];
    }
    const scope = pick("scope", (v) => choice(v, "course selection", ["all", "specific"]), "all");
    const next = {
      code: pick("code", (v) => cleanCode(string(v, "Code", 40)), ""),
      name: pick("name", (v) => optional(v, "Offer name", 80), null),
      scope,
      courseIds: scope === "all" ? [] : body.courseIds === undefined ? existing?.courseIds ?? [] : await idList(context, body.courseIds, "courses", "courses"),
      batchIds: body.batchIds === undefined ? existing?.batchIds ?? [] : await idList(context, body.batchIds, "batches", "batches"),
      visible: pick("visible", (v) => bool(v, "visibility"), true),
      percentOff: body.percentOff === undefined ? existing?.percentOff ?? null : body.percentOff === null ? null : integer(body.percentOff, "Percent off", 1, 100),
      amountOffMinor: body.amountOffMinor === undefined ? existing?.amountOffMinor ?? null : body.amountOffMinor === null ? null : integer(body.amountOffMinor, "Amount off", 1, 100_000_000),
      startsAt: pick("startsAt", (v) => new Date(instant(v, "Start")), new Date()),
      endsAt: body.endsAt === undefined ? existing?.endsAt ?? null : body.endsAt === null ? null : new Date(instant(body.endsAt, "End")),
      maxUses: body.maxUses === undefined ? existing?.maxUses ?? null : body.maxUses === null ? null : integer(body.maxUses, "Number of uses", 1, 1_000_000),
      perStudent: pick("perStudent", (v) => integer(v, "Uses per student", 1, 100), 1),
      // The smallest price only matters when the coupon is for every course.
      minPriceMinor: scope === "specific" ? 0 : pick("minPriceMinor", (v) => integer(v, "Minimum order value", 0, 100_000_000), 0),
      active: pick("active", (v) => bool(v, "active"), true),
    };
    if (!COUPON_CODE.test(next.code)) invalid("Use 3 to 24 letters, numbers, dashes or underscores for the code.");
    if ((next.percentOff === null) === (next.amountOffMinor === null)) invalid("Choose either a percentage or an amount off.");
    if (next.endsAt && new Date(next.endsAt) <= new Date(next.startsAt)) invalid("The coupon must end after it starts.");
    if (next.scope === "specific" && !next.courseIds.length) invalid("Choose at least one course for this coupon.");
    if (await context.db.one("SELECT 1 FROM forge.course_coupons WHERE branch_id=$1 AND code=$2 AND id<>$3", [a.branchId, next.code, existing?.id ?? ""])) conflict("You already have a coupon with this code.", "coupon-exists");
    if (next.name && await context.db.one("SELECT 1 FROM forge.course_coupons WHERE branch_id=$1 AND lower(name)=lower($2) AND id<>$3", [a.branchId, next.name, existing?.id ?? ""])) {
      conflict("You already have a coupon with this name.", "coupon-name-exists");
    }
    const couponId = existing?.id ?? id("cpn");
    const values = [couponId, a.branchId, next.code, next.name, next.scope, JSON.stringify(next.courseIds), JSON.stringify(next.batchIds), next.visible,
      next.percentOff, next.amountOffMinor, next.startsAt, next.endsAt, next.maxUses, next.perStudent, next.minPriceMinor, next.active];
    if (existing) {
      await context.db.rows(`UPDATE forge.course_coupons SET code=$3,name=$4,scope=$5,course_id=NULL,course_ids=$6::jsonb,batch_ids=$7::jsonb,visible=$8,percent_off=$9,amount_off_minor=$10,
        starts_at=$11,ends_at=$12,max_uses=$13,per_student=$14,min_price_minor=$15,active=$16,version=version+1 WHERE id=$1 AND branch_id=$2`, values);
    } else {
      await context.db.rows(`INSERT INTO forge.course_coupons (id,branch_id,code,name,scope,course_ids,batch_ids,visible,percent_off,amount_off_minor,starts_at,ends_at,max_uses,per_student,min_price_minor,active,created_by)
        VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`, [...values, a.userId]);
    }
    await audit(context, `course_coupon.${existing ? "updated" : "created"}`, "course_coupon", couponId, { code: next.code, percentOff: next.percentOff, amountOffMinor: next.amountOffMinor, active: next.active });
    const result = { id: couponId, ...next, version: (existing?.version ?? 0) + 1 };
    etag(context, result.version);
    return existing ? result : created(context, "/courses/coupons", result);
  });
}

export async function deleteCoupon(context: Context) {
  return context.db.transaction(async () => {
    const a = identify(context);
    const used = await context.db.one("SELECT 1 FROM forge.course_orders WHERE coupon_id=$1 AND branch_id=$2 AND status IN ('creating','created','completed') LIMIT 1", [context.params.id, a.branchId]);
    if (used) conflict("Students have used this coupon. Turn it off instead.", "coupon-used");
    const row = await context.db.one<{ code: string }>("DELETE FROM forge.course_coupons WHERE id=$1 AND branch_id=$2 RETURNING code", [context.params.id, a.branchId]);
    if (!row) missing("Coupon not found.");
    await audit(context, "course_coupon.deleted", "course_coupon", context.params.id!, { code: row.code });
    return { deleted: true };
  });
}
