import { csvDownload } from "../api/csv";
import { getCountries, getCountryCallingCode, parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/max";
import { branch } from "./branches";
import { desk, owners, staff } from "../domain/access";
import { limit, queryKeys, json, optional, string, type Data } from "../api/input";
import { authAdmin } from "../platform/supabase-auth";
import { audit } from "../services/audit";
import { conflict, forbidden, invalid, missing, Problem } from "../api/problem";
import { created, etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { gymDay } from "../domain/dates";
import { id, safeEqual, signature } from "../platform/crypto";
import { insert } from "../platform/postgres";

type Member = {
  id: string; firstName: string; lastName: string; memberCode: string; branchId: string; phone: string | null;
  email: string | null; notes: string | null; status: string; version: number; createdAt: Date;
  allowDuplicatePhone: boolean; duplicatePhoneReason: string | null;
};
const memberFields = `m.id,m.branch_id AS "branchId",m.member_code AS "memberCode",m.first_name AS "firstName",
  m.last_name AS "lastName",m.phone,m.email,m.notes,m.status,m.version,m.created_at AS "createdAt",
  m.allow_duplicate_phone AS "allowDuplicatePhone",m.duplicate_phone_reason AS "duplicatePhoneReason"`;

const callingRegions = new Map<string, CountryCode>([["1", "US"], ["7", "RU"], ["44", "GB"], ["61", "AU"]]);
export function normalizePhone(raw: unknown, defaultCountryCode: string): string | null {
  const value = optional(raw, "phone", 80);
  if (!value) return null;
  const callCode = defaultCountryCode.replace(/^\+/, "");
  const region = callingRegions.get(callCode) ?? getCountries().find(item => getCountryCallingCode(item) === callCode) ?? "IN";
  const parsed = parsePhoneNumberFromString(value, { defaultCountry: region, extract: false });
  if (!parsed?.isValid()) invalid("Phone number is not valid.");
  return parsed.number;
}

export async function member(context: Context, memberId = context.params.id, options: { lock?: boolean; active?: boolean } = {}): Promise<Member> {
  const a = identify(context);
  const result = await context.db.one<Member>(`
    SELECT ${memberFields} FROM forge.members m WHERE m.id=$1 AND m.branch_id=$2
      AND (NOT $3::bool OR EXISTS (SELECT 1 FROM forge.trainer_assignments t
        WHERE t.member_id=m.id AND t.branch_id=m.branch_id AND t.trainer_id=$4 AND t.assigned_to IS NULL))
    ${options.lock ? "FOR UPDATE OF m" : ""}
  `, [memberId, a.branchId, a.role === "trainer", a.trainerId]);
  if (!result || (options.active && result.status === "anonymized")) missing("Member not found.");
  return result;
}

export async function memberAccess(context: Context, memberId: string, today: string): Promise<string> {
  const a = identify(context);
  const result = await context.db.one<{ status: string }>(
    "SELECT forge.member_access_status($1,$2,$3) AS status", [a.branchId, memberId, today],
  );
  return result?.status ?? "none";
}

function cursorData(context: Context, filter: string): { after: string | null; highWater: string } {
  const value = context.query.get("cursor");
  if (!value) return { after: null, highWater: new Date().toISOString() };
  try {
    const [payload, signed, extra] = value.split(".");
    if (!payload || !signed || extra || value.length > 1400 || !safeEqual(signed, signature(payload))) throw new Error();
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (data.branch !== identify(context).branchId || data.filter !== filter
      || typeof data.after !== "string" || !Number.isFinite(Date.parse(data.highWater))) throw new Error();
    return { after: data.after, highWater: data.highWater };
  } catch {
    throw new Problem(400, "validation-error", "Malformed or filter-mismatched pagination cursor.");
  }
}

async function listMembers(context: Context) {
  queryKeys(context, ["q", "status", "trainerId", "renewalDue", "cursor", "limit"]);
  const b = await branch(context);
  const a = identify(context);
  const q = context.query.get("q")?.trim() || null;
  const status = context.query.get("status")?.trim() || null;
  const trainerId = context.query.get("trainerId")?.trim() || null;
  const renewal = context.query.get("renewalDue")?.toLowerCase() === "true";
  const pageSize = limit(context);
  const filter = JSON.stringify([q, status, trainerId, renewal, a.role, a.trainerId]);
  const { after, highWater } = cursorData(context, filter);
  const today = gymDay(b.timeZone);
  const items = await context.db.rows<{ id: string }>(`
    SELECT m.id,m.member_code AS "memberCode",m.first_name||' '||m.last_name AS "displayName",
      m.phone, access.status AS "accessStatus",m.version
    FROM forge.members m
    CROSS JOIN LATERAL (SELECT forge.member_access_status(m.branch_id,m.id,$3) AS status) access
    WHERE m.branch_id=$1 AND m.status<>'anonymized' AND ($2::text IS NULL OR m.search_text ILIKE $2)
      AND ($4::text IS NULL OR $4=access.status) AND ($5::text IS NULL OR m.id>$5) AND m.created_at<=$6
      AND (NOT $7::bool OR EXISTS (SELECT 1 FROM forge.trainer_assignments t
        WHERE t.branch_id=$1 AND t.member_id=m.id AND t.assigned_to IS NULL AND t.trainer_id=$8))
      AND ($9::text IS NULL OR EXISTS (SELECT 1 FROM forge.trainer_assignments t
        WHERE t.branch_id=$1 AND t.member_id=m.id AND t.assigned_to IS NULL AND t.trainer_id=$9))
      AND (NOT $10::bool OR EXISTS (SELECT 1 FROM (
          SELECT s.id,s.end_date FROM forge.memberships s WHERE s.member_id=m.id AND s.branch_id=$1
            AND s.status IN ('active','expired') AND s.cancel_effective_date IS NULL
          ORDER BY s.end_date DESC,s.id LIMIT 1
        ) renewal WHERE abs(renewal.end_date-$3)<=14 AND NOT EXISTS
          (SELECT 1 FROM forge.memberships next WHERE next.previous_membership_id=renewal.id)))
    ORDER BY m.id LIMIT $11
  `, [b.id, q ? `%${q.replace(/[\\%_]/g, "\\$&")}%` : null, today, status, after, highWater, a.role === "trainer", a.trainerId, trainerId, renewal, pageSize + 1]);
  const more = items.length > pageSize;
  if (more) items.pop();
  const last = items.at(-1);
  const next = more && last ? Buffer.from(JSON.stringify({ branch: b.id, filter, after: last.id, highWater })).toString("base64url") : null;
  return { items, nextCursor: next && `${next}.${signature(next)}` };
}

async function phoneConflict(context: Context, branchId: string, phone: string | null, override: boolean, except?: string) {
  if (!phone || override) return;
  await context.db.rows("SELECT pg_advisory_xact_lock(hashtext($1))", [`phone:${branchId}:${phone}`]);
  const duplicate = await context.db.one<{ member_code: string }>(`
    SELECT member_code FROM forge.members WHERE branch_id=$1 AND phone=$2 AND status<>'anonymized'
      AND ($3::text IS NULL OR id<>$3) LIMIT 1
  `, [branchId, phone, except ?? null]);
  if (duplicate) conflict(`Phone already belongs to member ${duplicate.member_code}.`, "duplicate-phone");
}

export async function createMemberRecord(context: Context, input: Data) {
  const a = identify(context);
  const b = await branch(context);
  const firstName = string(input.firstName, "firstName", 120);
  const lastName = string(input.lastName, "lastName", 120);
  const phone = normalizePhone(input.phone, b.defaultCountryCode);
  const allowDuplicatePhone = input.allowDuplicatePhone === true;
  const duplicatePhoneReason = optional(input.duplicatePhoneReason, "duplicatePhoneReason", 300);
  if (allowDuplicatePhone && a.role !== "owner") forbidden("Only Owners may override duplicate phone checks.");
  if (allowDuplicatePhone && !duplicatePhoneReason) invalid("duplicatePhoneReason is required when allowing a duplicate.");
  await phoneConflict(context, b.id, phone, allowDuplicatePhone);
  const sequence = await context.db.one<{ last_number: number }>(`
    INSERT INTO forge.member_sequences (branch_id,last_number) VALUES ($1,1)
    ON CONFLICT (branch_id) DO UPDATE SET last_number=member_sequences.last_number+1 RETURNING last_number
  `, [b.id]);
  if (!sequence) throw new Error("Member sequence was not allocated");
  const record = {
    id: id("mem"), memberCode: `M-${String(sequence.last_number).padStart(6, "0")}`,
    firstName, lastName, phone, email: optional(input.email, "email", 320), notes: optional(input.notes, "notes", 2000),
    status: "active", version: 1,
  };
  await insert(context.db, "members", {
    id: record.id, branch_id: b.id, member_code: record.memberCode, first_name: firstName, last_name: lastName,
    phone, email: record.email, notes: record.notes, allow_duplicate_phone: allowDuplicatePhone,
    duplicate_phone_reason: duplicatePhoneReason, legacy_reference: optional(input.legacyReference, "legacyReference", 120),
    status: record.status, version: record.version, created_at: new Date(),
  });
  await audit(context, "member.created", "member", record.id, { memberCode: record.memberCode });
  return record;
}

async function patchMember(context: Context) {
  const input = await json(context);
  const b = await branch(context);
  const a = identify(context);
  return context.db.transaction(async () => {
    const m = await member(context, context.params.id, { lock: true, active: true });
    matchVersion(context, m.version);
    const firstName = input.firstName == null ? m.firstName : string(input.firstName, "firstName", 120);
    const lastName = input.lastName == null ? m.lastName : string(input.lastName, "lastName", 120);
    const phone = input.phone == null ? m.phone : normalizePhone(input.phone, b.defaultCountryCode);
    const email = input.email == null ? m.email : optional(input.email, "email", 320);
    const notes = input.notes == null ? m.notes : optional(input.notes, "notes", 2000);
    const override = input.allowDuplicatePhone == null ? m.allowDuplicatePhone : input.allowDuplicatePhone === true;
    const reason = input.duplicatePhoneReason == null ? m.duplicatePhoneReason : optional(input.duplicatePhoneReason, "duplicatePhoneReason", 300);
    if (input.allowDuplicatePhone === true && a.role !== "owner") forbidden("Only Owners may override duplicate phone checks.");
    if (override && !reason) invalid("duplicatePhoneReason is required when allowing a duplicate.");
    if (phone !== m.phone || override !== m.allowDuplicatePhone) await phoneConflict(context, b.id, phone, override, m.id);
    await context.db.rows(`
      UPDATE forge.members SET first_name=$2,last_name=$3,phone=$4,email=$5,notes=$6,
        allow_duplicate_phone=$7,duplicate_phone_reason=$8,version=version+1 WHERE id=$1
    `, [m.id, firstName, lastName, phone, email, notes, override, reason]);
    await audit(context, "member.updated", "member", m.id);
    etag(context, m.version + 1);
    return { id: m.id, memberCode: m.memberCode, firstName, lastName, phone, email, notes, version: m.version + 1 };
  });
}

export function membershipRows(context: Context, m: Pick<Member, "branchId" | "id">) {
  return context.db.rows<{ id: string; status: string; startDate: string; endDate: string }>(`
    SELECT id,status,start_date AS "startDate",end_date AS "endDate"
    FROM forge.memberships WHERE branch_id=$1 AND member_id=$2 ORDER BY start_date DESC,id
  `, [m.branchId, m.id]);
}

async function getMember(context: Context) {
  const m = await member(context);
  const b = await branch(context);
  const values = [b.id, m.id];
  const results = await context.db.one(`
    SELECT
      ((SELECT coalesce(sum(total_minor),0) FROM forge.invoices WHERE branch_id=$1 AND member_id=$2 AND status<>'void')
        -(SELECT coalesce(sum(a.amount_minor),0) FROM forge.payment_allocations a JOIN forge.invoices i ON i.id=a.invoice_id
          WHERE i.branch_id=$1 AND i.member_id=$2 AND i.status<>'void'))::float8 AS "outstandingMinor",
      ((SELECT coalesce(sum(amount_minor),0) FROM forge.payments WHERE branch_id=$1 AND member_id=$2)
        -(SELECT coalesce(sum(a.amount_minor),0) FROM forge.payment_allocations a JOIN forge.payments p ON p.id=a.payment_id WHERE p.branch_id=$1 AND p.member_id=$2)
        -(SELECT coalesce(sum(r.amount_minor),0) FROM forge.refunds r JOIN forge.payments p ON p.id=r.payment_id WHERE p.branch_id=$1 AND p.member_id=$2))::float8 AS "unallocatedMinor",
      forge.member_access_status($1,$2,$3) AS "accessStatus",
      coalesce((SELECT jsonb_agg(r ORDER BY r."checkedInAt" DESC) FROM
        (SELECT id,checked_in_at AS "checkedInAt",gym_day AS "gymDay",source FROM forge.attendance
          WHERE branch_id=$1 AND member_id=$2 ORDER BY checked_in_at DESC,id LIMIT 10) r),'[]') AS "recentAttendance",
      coalesce((SELECT jsonb_agg(r ORDER BY r."assignedFrom" DESC) FROM
        (SELECT id,trainer_id AS "trainerId",assigned_from AS "assignedFrom",assigned_to AS "assignedTo"
          FROM forge.trainer_assignments WHERE branch_id=$1 AND member_id=$2) r),'[]') AS "trainerHistory",
      coalesce((SELECT jsonb_agg(r ORDER BY r."startsAt") FROM
        (SELECT b.id,b.class_id AS "classId",c.name AS "className",c.starts_at AS "startsAt",b.status,b.waitlist_seq AS "waitlistSeq"
          FROM forge.bookings b JOIN forge.classes c ON c.id=b.class_id
          WHERE b.branch_id=$1 AND b.member_id=$2 AND b.status IN ('booked','waitlisted') AND c.starts_at>=now()) r),'[]') AS "upcomingBookings"
  `, [...values, gymDay(b.timeZone)]);
  const { id: memberId, memberCode, firstName, lastName, phone, email, notes, status, version } = m;
  etag(context, version);
  return { id: memberId, memberCode, firstName, lastName, phone, email, notes, status, version, ...results, currency: b.currency, memberships: await membershipRows(context, m) };
}

async function exportMember(context: Context) {
  const m = await member(context);
  const memberships = await membershipRows(context, m);
  const invoices = await context.db.rows<{
    id: string; number: string; status: string; totalMinor: number; currency: string; issueDate: string;
  }>(`
    SELECT id,number,status,total_minor::float8 AS "totalMinor",currency,issue_date AS "issueDate"
    FROM forge.invoices WHERE branch_id=$1 AND member_id=$2 ORDER BY issue_date,id
  `, [m.branchId, m.id]);
  const attendance = await context.db.rows<{ id: string; gymDay: string; source: string }>(
    'SELECT id,gym_day AS "gymDay",source FROM forge.attendance WHERE branch_id=$1 AND member_id=$2 ORDER BY gym_day,id', [m.branchId, m.id],
  );
  const format = context.query.get("format")?.toLowerCase() ?? "json";
  await audit(context, "member.exported", "member", m.id, { format, rowCount: memberships.length + invoices.length + attendance.length });
  if (format === "csv") {
    function* rows() {
      yield ["Category", "Id", "Detail", "Date"];
      yield ["Member", m.memberCode, `${m.firstName} ${m.lastName}`, m.createdAt];
      for (const item of memberships) yield ["Membership", item.id, item.status, `${item.startDate}..${item.endDate}`];
      for (const item of invoices) yield ["Invoice", item.number, `${item.totalMinor} ${item.currency} (${item.status})`, item.issueDate];
      for (const item of attendance) yield ["Attendance", item.id, item.source, item.gymDay];
    }
    return csvDownload(context, `member-${m.memberCode}.csv`, rows());
  }
  const { id: memberId, memberCode, firstName, lastName, phone, email, status } = m;
  return { exportedAt: new Date(), member: { id: memberId, memberCode, firstName, lastName, phone, email, status },
    memberships, invoices: invoices.map(({ id, number, status, totalMinor, currency }) => ({ id, number, status, totalMinor, currency })), attendance };
}

export async function assignTrainer(context: Context, memberId: string, trainerId: string, today: string) {
  const a = identify(context);
  const trainer = await context.db.one<{ status: string }>("SELECT status FROM forge.trainers WHERE id=$1 AND branch_id=$2 FOR SHARE", [trainerId, a.branchId]);
  if (!trainer) missing("Trainer not found.");
  if (trainer.status !== "active") invalid("Inactive trainers cannot be assigned.");
  await context.db.rows("UPDATE forge.trainer_assignments SET assigned_to=$3 WHERE branch_id=$1 AND member_id=$2 AND assigned_to IS NULL", [a.branchId, memberId, today]);
  const assignmentId = id("ta");
  await insert(context.db, "trainer_assignments", {
    id: assignmentId, branch_id: a.branchId, member_id: memberId, trainer_id: trainerId, assigned_from: today,
    assigned_by: a.userId, created_at: new Date(),
  });
  await audit(context, "trainer.assigned", "member", memberId, { trainerId });
  return { id: assignmentId, trainerId, assignedFrom: today };
}

async function anonymize(context: Context) {
  const a = identify(context);
  const input = await json(context);
  string(input.reason, "reason", 500);
  const result = await context.db.transaction(async () => {
    const m = await member(context, context.params.id, { lock: true });
    if (m.status === "anonymized") {
      const pending = await context.db.one("SELECT 1 FROM forge.auth_erasure_tasks WHERE member_id=$1", [m.id]);
      if (!pending) conflict("Member is already anonymized.");
      return m;
    }
    await context.db.rows(`
      UPDATE forge.members SET first_name='Anonymized',last_name='Member',phone=NULL,email=NULL,notes=NULL,
        legacy_reference=NULL,allow_duplicate_phone=false,duplicate_phone_reason=NULL,
        status='anonymized',anonymized_at=now(),version=version+1 WHERE id=$1
    `, [m.id]);
    const linked = await context.db.rows<{ id: string; auth_user_id: string | null }>(`
      UPDATE forge.users SET status='disabled',email='anonymized+'||id||'@anonymized.invalid',
        display_name='Anonymized Member',auth_change_pending=true,version=version+1 WHERE member_id=$1 RETURNING id,auth_user_id
    `, [m.id]);
    for (const account of linked) {
      await context.db.rows("UPDATE forge.sessions SET revoked_at=now(),revoke_reason='member_anonymized' WHERE user_id=$1 AND revoked_at IS NULL", [account.id]);
      if (account.auth_user_id) await context.db.rows(`
        INSERT INTO forge.auth_erasure_tasks (auth_user_id,member_id) VALUES ($1,$2) ON CONFLICT DO NOTHING
      `, [account.auth_user_id, m.id]);
    }
    await context.db.rows(`
      UPDATE forge.deletion_requests SET status='approved',reviewed_by_user_id=$2,reviewed_at=now()
      WHERE member_id=$1 AND branch_id=$3 AND status='pending'
    `, [m.id, a.userId, a.branchId]);
    await context.db.rows("UPDATE forge.export_artifacts SET snapshot=NULL,deleted_at=now() WHERE branch_id=$1 AND member_id=$2 AND deleted_at IS NULL", [a.branchId, m.id]);
    await insert(context.db, "privacy_action_tombstones", {
      id: id("pat"), branch_id: a.branchId, target_type: "member", target_id: m.id, action_type: "anonymize_member",
      effective_at: new Date(), reason_code: "owner_approved", created_by: a.userId, created_at: new Date(),
    });
    await audit(context, "member.anonymized", "member", m.id, { memberId: m.id });
    return m;
  });
  const tasks = await context.db.rows<{ auth_user_id: string }>("SELECT auth_user_id FROM forge.auth_erasure_tasks WHERE member_id=$1", [result.id]);
  for (const task of tasks) {
    const deleted = await authAdmin().deleteUser(task.auth_user_id);
    if (deleted.error && deleted.error.status !== 404) {
      throw new Problem(503, "auth-unavailable", "The Forge record was anonymized. Retry to finish removing the Supabase identity.");
    }
    await context.db.rows("DELETE FROM forge.auth_erasure_tasks WHERE auth_user_id=$1 AND member_id=$2", [task.auth_user_id, result.id]);
  }
  return { id: result.id, status: "anonymized", memberCode: result.memberCode };
}

export const memberRoutes: Route[] = [
  { method: "GET", path: "/members", access: staff, handler: listMembers },
  { method: "POST", path: "/members", access: desk, async handler(context) {
    const input = await json(context);
    return context.db.transaction(async () => {
      const result = await createMemberRecord(context, input);
      etag(context, result.version);
      return created(context, `/members/${result.id}`, result);
    });
  } },
  { method: "GET", path: "/members/{id}", access: staff, handler: getMember },
  { method: "PATCH", path: "/members/{id}", access: desk, handler: patchMember },
  { method: "GET", path: "/members/{id}/history", access: desk, async handler(context) {
    const m = await member(context);
    const events = await context.db.rows(`
      SELECT e.id,e.membership_id AS "membershipId",e.type,e.occurred_on AS "occurredOn",e.payload::text AS "payloadJson"
      FROM forge.membership_events e JOIN forge.memberships s ON s.id=e.membership_id
      WHERE e.branch_id=$1 AND s.member_id=$2 ORDER BY e.created_at DESC,e.id
    `, [m.branchId, m.id]);
    return { memberships: await membershipRows(context, m), events };
  } },
  { method: "GET", path: "/members/{id}/export", access: owners, handler: exportMember },
  { method: "GET", path: "/members/deletion-requests", access: owners, async handler(context) {
    const items = await context.db.rows(`
      SELECT id,member_id AS "memberId",status,reason,created_at AS "createdAt"
      FROM forge.deletion_requests WHERE branch_id=$1 ORDER BY created_at DESC,id
    `, [identify(context).branchId]);
    return { items };
  } },
  { method: "POST", path: "/members/{id}/anonymize", access: owners, handler: anonymize },
  { method: "POST", path: "/members/{id}/trainer", access: desk, async handler(context) {
    const { trainerId } = await json(context);
    return context.db.transaction(async () => {
      const m = await member(context, context.params.id, { lock: true, active: true });
      const result = await assignTrainer(context, m.id, string(trainerId, "trainerId", 64), gymDay((await branch(context)).timeZone));
      return created(context, `/members/${m.id}`, result);
    });
  } },
];
