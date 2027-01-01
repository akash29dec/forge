import "server-only";
import { addDays, gymDay } from "../domain/dates";
import { boolean as bool, choice, json, object, optional, queryKeys, string, type Data } from "../api/input";
import { conflict, forbidden, invalid, missing } from "../api/problem";
import { identify, type Context } from "../api/context";
import { removeFromRoom } from "../platform/chat-rooms";
import { id } from "../platform/crypto";
import { razorpay, RazorpayError, type RazorpayKeys, type RazorpayLink, type RazorpayPayment } from "../platform/razorpay";
import { audit } from "../services/audit";
import { recordInvoice, refreshAccessAfterPayment } from "./billing";
import { branch, type Branch } from "./branches";
import { playableFields, videoTicket, type PlayableVideo } from "./course-videos";
import { throttle } from "./identity/credentials";
import { notifyStaff } from "./notifications";
import { asGateway, customer, gateway, isCaptured, safeUrl, settle, type Settled } from "./online-payments";
import { student } from "./student-app-shared";
import { couponCourses } from "./course-coupons";
import { cleanCode, MAX_LESSONS, ORDER_MINUTES } from "../../lib/courses/shared";
import {
  canSaveVideos, charges, planPrice, plansOf, planValidity, readOptions, validityText,
  type Address, type Charges, type CourseOptions, type Plan, type PriceMode, type Validity,
} from "../../lib/courses/terms";

/*
 * Selling and watching courses.
 *
 * Every sale is a row in course_orders: bought online, sold at the desk or given
 * for free. An online sale makes no invoice until the money has arrived, so a
 * student who changes their mind owes nothing and is never stopped at the door.
 * What a student may watch now is one row in course_access.
 */

interface CourseRow {
  id: string; title: string; priceMinor: number; currency: string; accessDays: number | null; status: string;
  priceMode: PriceMode; plans: Plan[]; expiresOn: string | null; options: CourseOptions;
}
const activeAccess = (alias: string) => `(${alias}.ends_at IS NULL OR ${alias}.ends_at>now())`;

/** Whether student `member` may see and buy course `alias`: public, or chosen for them or a batch they are in. */
export const visibleTo = (alias: string, member: string) => `(${alias}.visibility='public' OR (${alias}.visibility='selected' AND (coalesce(${alias}.audience->'members','[]'::jsonb) ? ${member}
  OR EXISTS (SELECT 1 FROM forge.batch_members vb WHERE vb.member_id=${member} AND vb.left_on IS NULL AND coalesce(${alias}.audience->'batches','[]'::jsonb) ? vb.batch_id))))`;

/** `member`: for a student, who only reaches published courses meant for them and still running on `today`. */
async function courseFor(context: Context, branchId: string, courseId: string | undefined, student?: { id: string; today: string }): Promise<CourseRow> {
  const row = await context.db.one<Omit<CourseRow, "priceMode" | "plans" | "options"> & { priceMode: PriceMode | null; plans: Plan[]; options: unknown }>(`
    SELECT c.id,c.title,c.price_minor::float8 AS "priceMinor",c.currency,c.access_days AS "accessDays",c.status,c.price_mode AS "priceMode",c.plans,
      to_char(c.expires_on,'YYYY-MM-DD') AS "expiresOn",c.options FROM forge.courses c WHERE c.id=$1 AND c.branch_id=$2
    ${student ? `AND c.status='published' AND (c.expires_on IS NULL OR c.expires_on>=$4::date) AND ${visibleTo("c", "$3")}` : ""}
  `, student ? [courseId, branchId, student.id, student.today] : [courseId, branchId]);
  if (!row) missing(student ? "This course is not on sale any more." : "Course not found.");
  return { ...row, ...plansOf(row), options: readOptions(row.options) };
}

const hasCourse = async (context: Context, courseId: string, memberId: string) =>
  Boolean(await context.db.one(`SELECT 1 FROM forge.course_access x WHERE x.course_id=$1 AND x.member_id=$2 AND ${activeAccess("x")}`, [courseId, memberId]));

function choosePlan(course: CourseRow, planId: string | null): Plan {
  const plan = course.plans.find((p) => p.id === planId) ?? (course.plans.length === 1 ? course.plans[0] : undefined);
  if (!plan) invalid(planId ? "That plan is not on sale any more. Choose another." : "Choose a plan.");
  return plan;
}

interface CouponRow { id: string; code: string; percentOff: number | null; amountOffMinor: number | null }

/** The coupon, or a reason in plain words why it cannot be used. Inside a transaction it is locked, so the last use is sold once. */
async function couponFor(context: Context, branchId: string, courseId: string, priceMinor: number, memberId: string, code: string | null, lock: boolean): Promise<CouponRow | null> {
  if (!code) return null;
  const found = await context.db.one<CouponRow & {
    courseId: string | null; scope: string; courseIds: string[]; started: boolean; ended: boolean; active: boolean; maxUses: number | null; perStudent: number; minPriceMinor: number; inBatch: boolean;
  }>(`
    SELECT id,code,percent_off AS "percentOff",amount_off_minor::float8 AS "amountOffMinor",course_id AS "courseId",scope,course_ids AS "courseIds",starts_at<=now() AS started,
      coalesce(ends_at<=now(),false) AS ended,active,max_uses AS "maxUses",per_student AS "perStudent",min_price_minor::float8 AS "minPriceMinor",
      (batch_ids='[]'::jsonb OR EXISTS (SELECT 1 FROM forge.batch_members bm WHERE bm.member_id=$3 AND bm.left_on IS NULL AND batch_ids ? bm.batch_id)) AS "inBatch"
    FROM forge.course_coupons WHERE branch_id=$1 AND code=$2 ${lock ? "FOR UPDATE" : ""}
  `, [branchId, cleanCode(code), memberId]);
  if (!found || !found.active || !found.started) invalid("This coupon code is not valid.");
  const row = couponCourses(found);
  if (row.ended) invalid("This coupon has expired.");
  if (row.scope === "specific" && !row.courseIds.includes(courseId)) invalid("This coupon is for another course.");
  if (!row.inBatch) invalid("This coupon is for another batch.");
  if (priceMinor < row.minPriceMinor) invalid("This price is below what the coupon needs.");
  const used = await context.db.one<{ mine: number; all: number }>(`
    SELECT count(*) FILTER (WHERE member_id=$2 AND (status='completed' OR (course_id<>$3 AND status IN ('creating','created') AND expires_at>now())))::int AS mine,
      count(*) FILTER (WHERE status='completed' OR (member_id<>$2 AND status IN ('creating','created') AND expires_at>now()))::int AS "all"
    FROM forge.course_orders WHERE coupon_id=$1
  `, [row.id, memberId, courseId]);
  if ((used?.mine ?? 0) >= row.perStudent) invalid(row.perStudent === 1 ? "You have already used this coupon." : "You have used this coupon as often as it allows.");
  if (row.maxUses !== null && (used?.all ?? 0) >= row.maxUses) invalid("This coupon has been used up.");
  return row;
}

/** Lets the student watch, from now, for as long as was bought. */
async function grant(context: Context, b: Pick<Branch, "id" | "timeZone">, courseId: string, validity: Validity, memberId: string, orderId: string): Promise<void> {
  const years = validity.unit === "year" ? validity.count! : 0;
  const months = validity.unit === "month" ? validity.count! : 0;
  const days = validity.unit === "day" ? validity.count! : 0;
  await context.db.rows(`
    INSERT INTO forge.course_access (course_id,member_id,branch_id,order_id,starts_at,ends_at) VALUES ($1,$2,$3,$4,now(),
      CASE WHEN $5::date IS NOT NULL THEN (($5::date+1)::timestamp AT TIME ZONE $6)
        WHEN $7::int+$8::int+$9::int>0 THEN now()+make_interval(years=>$7::int,months=>$8::int,days=>$9::int) END)
    ON CONFLICT (course_id,member_id) DO UPDATE SET order_id=excluded.order_id,starts_at=excluded.starts_at,ends_at=excluded.ends_at
  `, [courseId, memberId, b.id, orderId, validity.until ?? null, b.timeZone, years, months, days]);
}

interface NewOrder {
  course: CourseRow; plan: Plan; memberId: string; coupon: CouponRow | null; money: Charges; source: "online" | "desk" | "free"; status: "creating" | "completed";
  address: Address | null; invoiceId?: string | null;
}
async function insertOrder(context: Context, branchId: string, order: NewOrder): Promise<string> {
  const orderId = id("cor");
  const m = order.money;
  await context.db.rows(`
    INSERT INTO forge.course_orders (id,branch_id,member_id,course_id,coupon_id,source,list_minor,amount_minor,currency,status,invoice_id,expires_at,created_by,
      plan_id,validity,base_minor,tax_minor,tax_percent,fee_minor,address)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::varchar,$11,CASE WHEN $10::varchar='creating' THEN now()+interval '${ORDER_MINUTES} minutes' END,$12,$13,$14::jsonb,$15,$16,$17,$18,$19::jsonb)
  `, [orderId, branchId, order.memberId, order.course.id, order.coupon?.id ?? null, order.source, m.listMinor, m.totalMinor,
    order.course.currency, order.status, order.invoiceId ?? null, identify(context).userId, order.plan.id,
    JSON.stringify(planValidity(order.plan, order.course.expiresOn)), m.baseMinor, m.taxMinor, m.taxPercent, m.feeMinor, order.address ? JSON.stringify(order.address) : null]);
  return orderId;
}

const FREE: Omit<Charges, "listMinor"> = { discountMinor: 0, baseMinor: 0, taxMinor: 0, taxPercent: 0, taxInclusive: false, feeMinor: 0, totalMinor: 0 };

/** The invoice for a sale: the course, then tax and the handling charge when they are added on top. */
function invoiceLines(title: string, validity: Validity, sale: { baseMinor: number; taxMinor: number; taxPercent: number; feeMinor: number; totalMinor: number }) {
  const added = sale.totalMinor === sale.baseMinor + sale.taxMinor + sale.feeMinor;
  const inside = !added && sale.taxMinor ? `, includes ${sale.taxPercent}% tax` : "";
  const line = (description: string, unitPriceMinor: number) => ({ description: description.slice(0, 300), quantity: 1, unitPriceMinor, planVersionId: null });
  return [
    line(`Course: ${title} (${validityText(validity)}${inside})`, sale.baseMinor),
    ...(added && sale.taxMinor ? [line(`Tax ${sale.taxPercent}%: ${title}`, sale.taxMinor)] : []),
    ...(sale.feeMinor ? [line("Internet handling charge", sale.feeMinor)] : []),
  ];
}

/** Where printed material goes. Asked only for courses that send some. */
function addressInput(value: unknown): Address {
  const row = object(value ?? {});
  const need = (key: string, label: string, max: number) => {
    const text = typeof row[key] === "string" ? (row[key] as string).trim() : "";
    if (!text) invalid(`Enter the ${label} for sending the course material.`);
    return string(text, label, max);
  };
  const address = {
    name: need("name", "name", 120), phone: need("phone", "phone number", 20), line1: need("line1", "address", 200), line2: optional(row.line2, "Address line 2", 200) ?? "",
    city: need("city", "city", 80), state: need("state", "state", 80), pincode: need("pincode", "PIN code", 12),
  };
  if (!/^\+?[0-9 -]{7,20}$/.test(address.phone)) invalid("Enter a phone number with digits only.");
  if (!/^[A-Za-z0-9 -]{4,12}$/.test(address.pincode)) invalid("Enter the PIN code.");
  return address;
}

/** One sale at a time per student. */
async function lockStudent(context: Context, branchId: string, memberId: string) {
  const row = await context.db.one<{ name: string; phone: string | null; email: string | null }>(
    "SELECT trim(first_name||' '||last_name) AS name,phone,email FROM forge.members WHERE id=$1 AND branch_id=$2 AND status<>'anonymized' FOR UPDATE", [memberId, branchId]);
  if (!row) missing("Student not found.");
  return row;
}

// ---------- Buying in the student app ----------

interface OpenOrder { id: string; courseId: string; status: string; providerRef: string | null; shortUrl: string | null; amountMinor: number; couponId: string | null; planId: string | null; expiresAt: Date; stale: boolean }

const openOrder = (context: Context, courseId: string, memberId: string) => context.db.one<OpenOrder>(`
  SELECT id,course_id AS "courseId",status,provider_ref AS "providerRef",short_url AS "shortUrl",amount_minor::float8 AS "amountMinor",coupon_id AS "couponId",plan_id AS "planId",expires_at AS "expiresAt",
    created_at<now()-interval '2 minutes' AS stale FROM forge.course_orders WHERE course_id=$1 AND member_id=$2 AND status IN ('creating','created')
`, [courseId, memberId]);

/** Brings an order up to date with Razorpay. A payment is saved with its invoice, and the course opens, in one step. */
async function applyOrder(context: Context, b: Branch, orderId: string, remote: Pick<RazorpayLink, "id" | "status">, payment: RazorpayPayment | null): Promise<Settled | null> {
  return asGateway(context, b, () => context.db.transaction(async () => {
    const order = await context.db.one<{
      memberId: string; courseId: string; amountMinor: number; providerRef: string | null; title: string; accessDays: number | null;
      validity: Validity | null; baseMinor: number | null; taxMinor: number; taxPercent: number; feeMinor: number;
    }>(`
      SELECT o.member_id AS "memberId",o.course_id AS "courseId",o.amount_minor::float8 AS "amountMinor",o.provider_ref AS "providerRef",c.title,c.access_days AS "accessDays",
        o.validity,o.base_minor::float8 AS "baseMinor",o.tax_minor::float8 AS "taxMinor",o.tax_percent::float8 AS "taxPercent",o.fee_minor::float8 AS "feeMinor"
      FROM forge.course_orders o JOIN forge.courses c ON c.id=o.course_id WHERE o.id=$1 AND o.branch_id=$2
    `, [orderId, b.id]);
    if (!order || (order.providerRef && order.providerRef !== remote.id)) return null;
    if (!isCaptured(payment)) {
      if (["cancelled", "expired"].includes(remote.status)) {
        await context.db.rows("UPDATE forge.course_orders SET status=$2,updated_at=now() WHERE id=$1 AND status IN ('creating','created')", [orderId, remote.status]);
      }
      return null;
    }
    // Orders made before pricing plans say nothing about validity or tax.
    const validity: Validity = order.validity ?? (order.accessDays ? { count: order.accessDays, unit: "day" } : {});
    let invoiceId: string | null = null;
    let twice = false;
    const settled = await settle(context, b, order.memberId, payment, async () => {
      twice = await hasCourse(context, order.courseId, order.memberId);
      if (twice) return null;
      const today = gymDay(b.timeZone);
      invoiceId = (await recordInvoice(context, b, order.memberId, today, today, invoiceLines(order.title, validity,
        { baseMinor: order.baseMinor ?? order.amountMinor, taxMinor: order.taxMinor, taxPercent: order.taxPercent, feeMinor: order.feeMinor, totalMinor: order.amountMinor }), null, payment.currency.toUpperCase())).id;
      return invoiceId;
    }, `Course: ${order.title}`);
    if (!settled) return null;
    await context.db.rows("UPDATE forge.course_orders SET status='completed',payment_id=$2,invoice_id=$3,provider_ref=$4,updated_at=now() WHERE id=$1", [orderId, settled.paymentId, invoiceId, remote.id]);
    if (twice) {
      await notifyStaff(context, b.id, {
        kind: "refund", title: `Paid twice for the course ${order.title}`, body: "The student already had this course, so the money is kept as their credit. Refund it or use it for fees.",
        href: `/members/${order.memberId}`, memberId: order.memberId, tag: `course-twice-${orderId}`,
      });
    } else {
      await grant(context, b, order.courseId, validity, order.memberId, orderId);
      await announceSale(context, settled.paymentId, order.courseId, order.title);
    }
    await audit(context, "course.bought", "course", order.courseId, { orderId, memberId: order.memberId, amountMinor: payment.amount });
    return settled;
  }));
}

/**
 * The payment has already told staff and the student that money arrived. This words the same
 * notice and alerts around the course: who bought what, and where the student can start.
 */
async function announceSale(context: Context, paymentId: string, courseId: string, title: string): Promise<void> {
  const paid = await context.db.one<{ name: string; amount: string }>(`SELECT trim(m.first_name||' '||m.last_name) AS name,forge.money_text(p.amount_minor,p.currency) AS amount
    FROM forge.payments p JOIN forge.members m ON m.id=p.member_id WHERE p.id=$1`, [paymentId]);
  if (!paid) return;
  const staffTitle = `${paid.name} bought ${title}`;
  await context.db.rows(`UPDATE forge.staff_notifications SET title=left($2,160),body=left($3||coalesce('. '||body,''),400)
    WHERE kind='payment' AND data->>'paymentId'=$1`, [paymentId, staffTitle, `${paid.amount} paid for the course`]);
  await context.db.rows(`UPDATE forge.push_outbox o SET
      title=left(CASE WHEN s.app='staff' THEN $2 ELSE $4 END,160),body=left(CASE WHEN s.app='staff' THEN $3 ELSE $5 END,400),
      href=CASE WHEN s.app='staff' THEN o.href ELSE $6 END
    FROM forge.push_subscriptions s WHERE s.id=o.subscription_id AND o.tag=left('payment-'||$1,64)`,
  [paymentId, staffTitle, `${paid.amount} paid for the course`, `Course bought: ${title}`, `Payment of ${paid.amount} received. Start learning now.`, `/app/#/courses/${courseId}`]);
}

/** From the webhook: the link may belong to a course order. */
export async function applyCourseLink(context: Context, b: Branch, remote: RazorpayLink, payment: RazorpayPayment | null): Promise<{ matched: boolean; settled: Settled | null }> {
  const row = await context.db.one<{ id: string }>("SELECT id FROM forge.course_orders WHERE branch_id=$1 AND (provider_ref=$2 OR id=$3)", [b.id, remote.id, remote.reference_id ?? ""]);
  return row ? { matched: true, settled: await applyOrder(context, b, row.id, remote, payment) } : { matched: false, settled: null };
}

/** Asks Razorpay how an order stands. */
async function refreshOrder(context: Context, b: Branch, keys: RazorpayKeys, order: OpenOrder): Promise<Settled | null> {
  if (!order.providerRef) return null;
  const remote = await razorpay<RazorpayLink>(keys, "GET", `/payment_links/${encodeURIComponent(order.providerRef)}`);
  const paid = [remote.payments ?? []].flat().find((p) => p.status === "captured");
  const payment = remote.status === "paid" && paid ? await razorpay<RazorpayPayment>(keys, "GET", `/payments/${encodeURIComponent(paid.payment_id)}`) : null;
  return applyOrder(context, b, order.id, remote, payment);
}

/** Closes the payment page of an order. If it was paid in the meantime the payment is saved instead. */
async function closeOrder(context: Context, b: Branch, keys: RazorpayKeys, order: OpenOrder): Promise<Settled | null> {
  if (!order.providerRef) {
    await context.db.rows("UPDATE forge.course_orders SET status='failed',updated_at=now() WHERE id=$1 AND status='creating'", [order.id]);
    return null;
  }
  try {
    const remote = await razorpay<RazorpayLink>(keys, "POST", `/payment_links/${encodeURIComponent(order.providerRef)}/cancel`);
    return await applyOrder(context, b, order.id, remote, null);
  } catch (error) {
    if (!(error instanceof RazorpayError) || error.upstreamStatus !== 400) throw error;
    return refreshOrder(context, b, keys, order);
  }
}

/** What the student chose: a plan, a coupon and, for courses with material, an address. */
const choiceInput = async (context: Context) => {
  const body: Data = await json(context, 4_096);
  return { code: optional(body.couponCode, "Coupon", 40), planId: optional(body.planId, "Plan", 40), address: body.address, web: body.web === true };
};

/** What the course costs this student with a plan and a coupon. */
export async function quoteCourse(context: Context) {
  const { branchId, memberId } = student(context);
  await throttle(context, "course-coupon", memberId, 20, "global");
  const input = await choiceInput(context);
  const b = await branch(context);
  const course = await courseFor(context, branchId, context.params.id, { id: memberId, today: gymDay(b.timeZone) });
  const plan = choosePlan(course, input.planId);
  const coupon = await couponFor(context, branchId, course.id, planPrice(plan), memberId, input.code, false);
  return { ...charges(planPrice(plan), coupon, course.options), currency: course.currency, couponCode: coupon?.code ?? null, planId: plan.id };
}

/** `{ url }` of the payment page, or `{ owned: true }` when nothing has to be paid. */
export async function buyCourse(context: Context) {
  const { branchId, memberId } = student(context);
  await throttle(context, "student-pay", memberId, 5, "global");
  const input = await choiceInput(context);
  const b = await branch(context);
  const course = await courseFor(context, branchId, context.params.id, { id: memberId, today: gymDay(b.timeZone) });
  if (await hasCourse(context, course.id, memberId)) return { owned: true };
  const plan = choosePlan(course, input.planId);
  const address = course.options.shipping.on ? addressInput(input.address) : null;

  const waiting = await openOrder(context, course.id, memberId);
  if (waiting?.status === "creating" && !waiting.stale) conflict("The payment page is being made. Try again in a moment.", "order-in-progress");
  let keys: RazorpayKeys | null = null;
  if (waiting) {
    keys = (await gateway(context, b.id, { evenIfOff: true })).keys;
    const wanted = await couponFor(context, branchId, course.id, planPrice(plan), memberId, input.code, false);
    const same = waiting.status === "created" && waiting.couponId === (wanted?.id ?? null) && waiting.planId === plan.id
      && waiting.amountMinor === charges(planPrice(plan), wanted, course.options).totalMinor && new Date(waiting.expiresAt).getTime() > Date.now() + 5 * 60_000;
    // The same page can be used again, unless it was paid and the news has not arrived.
    const settled = same ? await refreshOrder(context, b, keys, waiting) : await closeOrder(context, b, keys, waiting);
    if (settled) {
      await refreshAccessAfterPayment(context, b, memberId);
      return { owned: true };
    }
    if (same && (await openOrder(context, course.id, memberId))?.id === waiting.id) {
      if (address) await context.db.rows("UPDATE forge.course_orders SET address=$2::jsonb WHERE id=$1", [waiting.id, JSON.stringify(address)]);
      return { url: waiting.shortUrl };
    }
  }

  const placed = await context.db.transaction(async () => {
    const person = await lockStudent(context, branchId, memberId);
    const coupon = await couponFor(context, branchId, course.id, planPrice(plan), memberId, input.code, true);
    const money = charges(planPrice(plan), coupon, course.options);
    if (await hasCourse(context, course.id, memberId)) return null;
    if (await openOrder(context, course.id, memberId)) conflict("The payment page is being made. Try again in a moment.", "order-in-progress");
    const order = { course, plan, memberId, coupon, money, address };
    if (money.totalMinor === 0) {
      await grant(context, b, course.id, planValidity(plan, course.expiresOn), memberId, await insertOrder(context, branchId, { ...order, source: "free", status: "completed" }));
      await audit(context, "course.taken_free", "course", course.id, { memberId, coupon: coupon?.code ?? null });
      await notifyStaff(context, branchId, {
        kind: "payment", title: `${person.name} joined ${course.title}`, body: coupon ? `Free with coupon ${coupon.code}` : "Free course",
        href: `/members/${memberId}`, memberId, tag: `course-free-${course.id}-${memberId}`,
      });
      return null;
    }
    const online = await gateway(context, b.id);
    if (!online.studentPay) conflict("Paying in the app is turned off. Ask the academy how to buy this course.", "online-payments-off");
    keys = online.keys;
    return { orderId: await insertOrder(context, branchId, { ...order, source: "online", status: "creating" }), amountMinor: money.totalMinor, person };
  });
  if (!placed) return { owned: true };

  const { orderId, amountMinor, person } = placed;
  const origin = context.request.nextUrl.origin;
  try {
    const remote = await razorpay<RazorpayLink>(keys!, "POST", "/payment_links", {
      amount: amountMinor, currency: course.currency, reference_id: orderId, description: `${b.name}: ${course.title}`.slice(0, 200),
      expire_by: Math.floor(Date.now() / 1000) + ORDER_MINUTES * 60, customer: customer(person), notify: { sms: false, email: false },
      reminder_enable: false, notes: { forge_ref: orderId, course: course.title.slice(0, 200) },
      // A browser comes straight back to the course. The Android app pays in the phone's browser, so it gets no address.
      ...(input.web && origin.startsWith("https://") ? { callback_url: `${origin}/app/?bought=${course.id}`, callback_method: "get" } : {}),
    });
    const url = safeUrl(remote.short_url);
    await context.db.rows(`UPDATE forge.course_orders SET status=CASE WHEN status='creating' THEN 'created' ELSE status END,provider_ref=$2,short_url=$3,updated_at=now() WHERE id=$1`, [orderId, remote.id, url]);
    return { url };
  } catch (error) {
    await context.db.rows("UPDATE forge.course_orders SET status='failed',updated_at=now() WHERE id=$1 AND status='creating'", [orderId]);
    throw error;
  }
}

/** "I have paid": asks Razorpay when its message has not arrived. */
export async function checkCourse(context: Context) {
  const { memberId } = student(context);
  await throttle(context, "student-pay", memberId, 5, "global");
  const b = await branch(context);
  const order = await openOrder(context, context.params.id!, memberId);
  if (order) {
    const { keys } = await gateway(context, b.id, { evenIfOff: true });
    if (await refreshOrder(context, b, keys, order)) await refreshAccessAfterPayment(context, b, memberId);
  }
  return { owned: await hasCourse(context, context.params.id!, memberId) };
}

// ---------- At the desk ----------

export async function courseStudents(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  const course = await courseFor(context, a.branchId, context.params.id);
  const items = await context.db.rows(`
    SELECT x.member_id AS "memberId",trim(m.first_name||' '||m.last_name) AS name,m.member_code AS "memberCode",x.starts_at AS "startsAt",x.ends_at AS "endsAt",
      o.source,o.amount_minor::float8 AS "amountMinor",o.currency,o.invoice_id AS "invoiceId",k.code AS "couponCode",o.address,o.shipped_at AS "shippedAt",
      (SELECT count(*)::int FROM forge.course_progress p JOIN forge.course_lessons l ON l.id=p.lesson_id WHERE p.member_id=x.member_id AND l.course_id=x.course_id) AS "lessonsDone",
      (SELECT max(p.done_at) FROM forge.course_progress p JOIN forge.course_lessons l ON l.id=p.lesson_id WHERE p.member_id=x.member_id AND l.course_id=x.course_id) AS "lastDoneAt",
      (SELECT count(*)::int FROM forge.course_attempts t WHERE t.course_id=x.course_id AND t.member_id=x.member_id AND t.submitted_at IS NOT NULL) AS attempts,
      (SELECT count(DISTINCT (t.lesson_id,t.item_id))::int FROM forge.course_attempts t WHERE t.course_id=x.course_id AND t.member_id=x.member_id AND t.passed) AS passed,
      (SELECT count(*)::int FROM forge.meeting_attendance ma WHERE ma.member_id=x.member_id AND ma.meeting_id IN (
        SELECT i->>'meetingId' FROM forge.course_lessons l, jsonb_array_elements(l.items) i WHERE l.course_id=x.course_id AND i->>'type'='live')) AS "liveAttended"
    FROM forge.course_access x JOIN forge.members m ON m.id=x.member_id LEFT JOIN forge.course_orders o ON o.id=x.order_id LEFT JOIN forge.course_coupons k ON k.id=o.coupon_id
    WHERE x.course_id=$1 AND x.branch_id=$2 AND m.status<>'anonymized' ORDER BY x.starts_at DESC,x.member_id LIMIT 500
  `, [course.id, a.branchId]);
  return { items };
}

/** Free, or with an invoice that is paid like any other fee. The student can watch at once either way. */
export async function giveCourse(context: Context) {
  const a = identify(context);
  const body = await json(context, 4_096);
  const memberId = string(body.memberId, "Student", 64);
  const how = choice(body.how, "way to give it", ["free", "invoice"]);
  const code = how === "invoice" ? optional(body.couponCode, "Coupon", 40) : null;
  const b = await branch(context);
  const course = await courseFor(context, a.branchId, context.params.id);
  const plan = choosePlan(course, optional(body.planId, "Plan", 40));
  // The desk may know the address later; the student's own purchase always asks.
  const address = body.address == null ? null : addressInput(body.address);
  const today = gymDay(b.timeZone);
  if (course.expiresOn && course.expiresOn < today) conflict("This course has passed its expiry date. Change the date first.", "course-expired");
  const result = await context.db.transaction(async () => {
    await lockStudent(context, a.branchId, memberId);
    if (await hasCourse(context, course.id, memberId)) conflict("This student already has the course.", "course-owned");
    // An open payment page would take the money a second time.
    if (await openOrder(context, course.id, memberId)) conflict("This student has a payment page open for this course. Wait until it is paid or closes, at most an hour.", "order-open");
    const coupon = await couponFor(context, a.branchId, course.id, planPrice(plan), memberId, code, true);
    // No handling charge at the desk: nothing is paid over the internet.
    const money = how === "free" ? { listMinor: planPrice(plan), ...FREE }
      : charges(planPrice(plan), coupon, { ...course.options, handling: { academyPays: true, percent: 0 } });
    const validity = planValidity(plan, course.expiresOn);
    const invoice = money.totalMinor > 0 ? await recordInvoice(context, b, memberId, today, addDays(today, 7), invoiceLines(course.title, validity, money), null, course.currency) : null;
    const orderId = await insertOrder(context, a.branchId, { course, plan, memberId, coupon, money, address, source: invoice ? "desk" : "free", status: "completed", invoiceId: invoice?.id ?? null });
    await grant(context, b, course.id, validity, memberId, orderId);
    await audit(context, "course.given", "course", course.id, { memberId, how, amountMinor: money.totalMinor, invoiceNumber: invoice?.number ?? null });
    return { memberId, amountMinor: money.totalMinor, invoiceId: invoice?.id ?? null, invoiceNumber: invoice?.number ?? null };
  });
  return context.respond(result, 201);
}

/** Ticks off that the printed material was sent. */
export async function markShipped(context: Context) {
  const a = identify(context);
  const shipped = bool((await json(context, 256)).shipped, "sent");
  return context.db.transaction(async () => {
    const row = await context.db.one(`UPDATE forge.course_orders o SET shipped_at=CASE WHEN $4::bool THEN coalesce(o.shipped_at,now()) END,updated_at=now()
      FROM forge.course_access x WHERE x.order_id=o.id AND x.course_id=$1 AND x.member_id=$2 AND x.branch_id=$3 RETURNING o.id`, [context.params.id, context.params.memberId, a.branchId, shipped]);
    if (!row) missing("This student does not have the course.");
    await audit(context, "course.material_sent", "course", context.params.id!, { memberId: context.params.memberId, shipped });
    return { shipped };
  });
}

/** Closes the course for one student. Money is not touched: refund the payment separately. */
export async function takeCourse(context: Context) {
  const a = identify(context);
  const removed = await context.db.transaction(async () => {
    const row = await context.db.one("DELETE FROM forge.course_access WHERE course_id=$1 AND member_id=$2 AND branch_id=$3 RETURNING member_id", [context.params.id, context.params.memberId, a.branchId]);
    if (!row) missing("This student does not have the course.");
    await audit(context, "course.removed", "course", context.params.id!, { memberId: context.params.memberId });
    return { removed: true };
  });
  await removeFromRoom(a.branchId, context.params.id!, context.params.memberId!);
  return removed;
}

// ---------- Watching ----------

/** Where the request comes from, as the student app says it. */
export const fromWeb = (context: Context) => context.query.get("on") === "web";

export async function watchLesson(context: Context) {
  queryKeys(context, ["from", "on", "save"]);
  const { branchId, memberId } = student(context);
  const row = await context.db.one<PlayableVideo & { allowed: boolean; options: unknown }>(`
    SELECT ${playableFields},c.options,(EXISTS (SELECT 1 FROM forge.course_access x WHERE x.course_id=c.id AND x.member_id=$3 AND ${activeAccess("x")})
      OR (l.preview AND c.status='published' AND ${visibleTo("c", "$3")})) AS allowed
    FROM forge.course_lessons l JOIN forge.courses c ON c.id=l.course_id JOIN forge.course_videos v ON v.id=l.video_id AND v.status='ready' WHERE l.id=$1 AND l.branch_id=$2
  `, [context.params.id, branchId, memberId]);
  if (!row) missing("This lesson is no longer available.");
  if (!row.allowed) forbidden("This lesson is part of a course you don't have.");
  const options = readOptions(row.options);
  if (!options.webVideos && fromWeb(context)) forbidden("Watch this course in the academy's app, not in a browser.");
  if (context.query.get("save") === "1" && !canSaveVideos(options)) forbidden("This course cannot be saved for watching offline.");
  // Each opening is one view. Asking for the next links of the same viewing is not.
  if (options.restrict.on && (context.query.get("from") ?? "0") === "0") {
    const { maxViews, maxMinutes } = options.restrict;
    const counted = await context.db.one(`
      INSERT INTO forge.course_views (lesson_id,member_id,branch_id,views) VALUES ($1,$2,$3,1)
      ON CONFLICT (lesson_id,member_id) DO UPDATE SET views=course_views.views+1
        WHERE ($4::int IS NULL OR course_views.views<$4::int) AND ($5::int IS NULL OR course_views.seconds<$5::int*60) RETURNING views
    `, [context.params.id, memberId, branchId, maxViews, maxMinutes]);
    if (!counted) forbidden("You have watched this lesson as often as the course allows. Ask the academy if you need more.");
  }
  return videoTicket(context, row);
}

/** Lessons watched to the end. Sending one again changes nothing, so the app may retry after being offline. */
export async function saveProgress(context: Context) {
  const { branchId, memberId } = student(context);
  const { lessonIds } = await json(context, 16_384);
  if (!Array.isArray(lessonIds) || !lessonIds.length || lessonIds.length > MAX_LESSONS) invalid("lessonIds must be a list.");
  await context.db.rows(`
    INSERT INTO forge.course_progress (member_id,lesson_id,branch_id)
    SELECT $1,l.id,$2 FROM forge.course_lessons l JOIN forge.course_access x ON x.course_id=l.course_id AND x.member_id=$1 WHERE l.branch_id=$2 AND l.id=ANY($3::text[]) ON CONFLICT DO NOTHING
  `, [memberId, branchId, lessonIds.map((value) => string(value, "lesson", 64))]);
  return { saved: true };
}

// ---------- What GET /app/sync sends ($1 branch, $2 student, $3 branch day; `mine` are the student's batches) ----------

const ownedSql = `EXISTS (SELECT 1 FROM forge.course_access x WHERE x.course_id=c.id AND x.member_id=$2 AND ${activeAccess("x")})`;
const onSaleSql = `(c.status='published' AND (c.expires_on IS NULL OR c.expires_on>=$3::date) AND (c.visibility='public' OR (c.visibility='selected'
  AND (coalesce(c.audience->'members','[]'::jsonb) ? $2 OR EXISTS (SELECT 1 FROM mine WHERE coalesce(c.audience->'batches','[]'::jsonb) ? mine.batch_id)))))`;

/** What a subchapter holds. Without the course (or a free preview) only the names go out. Quiz answers never do. */
const itemsSql = `coalesce((SELECT jsonb_agg(CASE WHEN ${ownedSql} OR (l.preview AND ${onSaleSql})
      THEN (e.item - 'questions') || jsonb_build_object('questionCount',jsonb_array_length(coalesce(e.item->'questions','[]'::jsonb)))
      ELSE jsonb_build_object('id',e.item->'id','type',e.item->'type','title',e.item->'title') END ORDER BY e.n)
    FROM jsonb_array_elements(l.items) WITH ORDINALITY e(item,n)),'[]')`;

/** Coupons shown to the student as offers on this course. */
const offersSql = `coalesce((SELECT jsonb_agg(jsonb_build_object('code',k.code,'name',k.name,'percentOff',k.percent_off,'amountOffMinor',k.amount_off_minor,
      'minPriceMinor',k.min_price_minor,'endsAt',k.ends_at) ORDER BY k.created_at DESC)
    FROM forge.course_coupons k WHERE k.branch_id=$1 AND k.active AND k.visible AND k.starts_at<=now() AND (k.ends_at IS NULL OR k.ends_at>now())
      AND CASE WHEN k.course_id IS NOT NULL THEN k.course_id=c.id WHEN k.scope='specific' THEN k.course_ids ? c.id ELSE true END
      AND (k.batch_ids='[]'::jsonb OR EXISTS (SELECT 1 FROM mine WHERE k.batch_ids ? mine.batch_id))
      AND (k.max_uses IS NULL OR k.max_uses>(SELECT count(*) FROM forge.course_orders o WHERE o.coupon_id=k.id AND o.status='completed'))
      AND k.per_student>(SELECT count(*) FROM forge.course_orders o WHERE o.coupon_id=k.id AND o.member_id=$2 AND o.status='completed')),'[]')`;

/** Courses on sale to this student, and others they already have. */
export const courseSyncSql = `coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'title',c.title,'summary',c.summary,'imageRef',c.image_ref,'background',c.background,
    'priceMinor',c.price_minor,'currency',c.currency,'accessDays',c.access_days,'onSale',${onSaleSql},'createdAt',c.created_at,
    'priceMode',c.price_mode,'plans',c.plans,'expiresOn',to_char(c.expires_on,'YYYY-MM-DD'),'options',c.options,'featured',c.featured,'isNew',c.is_new,'categories',c.categories,
    'faculty',coalesce((SELECT jsonb_agg(tr.name ORDER BY tr.name) FROM forge.trainers tr WHERE tr.branch_id=$1 AND c.faculty ? tr.id),'[]'),
    'offers',CASE WHEN ${onSaleSql} AND NOT ${ownedSql} THEN ${offersSql} ELSE '[]'::jsonb END,
    'lessons',coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.id,'section',l.section,'title',l.title,'notes',l.notes,'preview',l.preview,'videoId',v.id,'seconds',coalesce(v.seconds,0),'bytes',coalesce(v.bytes,0),
        'items',${itemsSql}) ORDER BY l.sort_order,l.created_at)
      FROM forge.course_lessons l LEFT JOIN forge.course_videos v ON v.id=l.video_id AND v.status='ready' WHERE l.course_id=c.id AND (v.id IS NOT NULL OR l.items<>'[]'::jsonb)),'[]'))
    ORDER BY c.featured DESC,c.sort_order,c.created_at DESC)
  FROM forge.courses c WHERE c.branch_id=$1 AND (${onSaleSql} OR ${ownedSql})),'[]')`;

export const myCourseSyncSql = `jsonb_build_object(
    'owned',coalesce((SELECT jsonb_agg(jsonb_build_object('courseId',x.course_id,'endsAt',x.ends_at,'since',x.starts_at,'paidMinor',o.amount_minor,'currency',o.currency) ORDER BY x.course_id)
      FROM forge.course_access x LEFT JOIN forge.course_orders o ON o.id=x.order_id WHERE x.member_id=$2 AND x.branch_id=$1 AND ${activeAccess("x")}),'[]'),
    'done',coalesce((SELECT jsonb_agg(p.lesson_id ORDER BY p.lesson_id) FROM forge.course_progress p WHERE p.member_id=$2 AND p.branch_id=$1),'[]'),
    'views',coalesce((SELECT jsonb_object_agg(w.lesson_id,jsonb_build_object('views',w.views,'seconds',w.seconds)) FROM forge.course_views w WHERE w.member_id=$2 AND w.branch_id=$1),'{}'),
    'waiting',coalesce((SELECT jsonb_agg(o.course_id ORDER BY o.course_id) FROM forge.course_orders o WHERE o.member_id=$2 AND o.branch_id=$1 AND o.status='created'
      AND o.created_at>now()-interval '1 day'),'[]'))`;
