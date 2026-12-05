using System.Text.Json;
using Forge.Api.Infrastructure;
using Forge.Application.Abstractions;
using Forge.Application.Problems;
using Forge.Application.Security;
using Forge.Domain.Entities;
using Forge.Domain.Exceptions;
using Forge.Domain.Primitives;
using Forge.Domain.Security;
using Forge.Domain.StateMachines;
using Forge.Infrastructure.Export;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Phone;
using Forge.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Forge.Api.Endpoints;

public sealed record CreateMemberRequest(
    string FirstName,
    string LastName,
    string? Phone,
    string? Email,
    string? Notes,
    string? LegacyReference,
    bool AllowDuplicatePhone = false,
    string? DuplicatePhoneReason = null);

public sealed record PatchMemberRequest(
    string? FirstName,
    string? LastName,
    string? Phone,
    string? Email,
    string? Notes,
    bool? AllowDuplicatePhone,
    string? DuplicatePhoneReason);

public sealed record AssignTrainerRequest(string TrainerId);

public sealed record AnonymizeMemberRequest(string Reason);

public sealed record DeletionRequestCreate(string Reason);

public static class MembersEndpoints
{
    public static IEndpointRouteBuilder MapMembersEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/v1/members", async (
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateAllowedQueryParams(httpContext.Request, "q", "status", "trainerId", "renewalDue", "cursor", "limit");
            var limit = ApiHelpers.ParseLimit(httpContext.Request);
            var current = (CurrentSessionContext)session;
            var branchId = current.BranchId!;
            var branch = await db.Branches.AsNoTracking().FirstAsync(b => b.Id == branchId, ct);
            var today = GymDay.FromUtcInstant(clock.UtcNow, branch.TimeZone);

            var q = httpContext.Request.Query["q"].ToString().Trim();
            var statusFilter = httpContext.Request.Query["status"].ToString().Trim();
            var trainerFilter = httpContext.Request.Query["trainerId"].ToString().Trim();
            var renewalDue = string.Equals(httpContext.Request.Query["renewalDue"].ToString(), "true", StringComparison.OrdinalIgnoreCase);
            var cursorRaw = httpContext.Request.Query["cursor"].ToString();
            var querySig = $"{q}|{statusFilter}|{trainerFilter}|{renewalDue}";

            var membersQuery = db.Members.AsNoTracking().Where(m => m.BranchId == branchId && m.Status != "anonymized");

            // Trainers only see their currently assigned members (Sec 3.2)
            if (current.Role == RoleNames.Trainer)
            {
                if (string.IsNullOrEmpty(current.TrainerId))
                {
                    return Results.Ok(new { items = Array.Empty<object>(), nextCursor = (string?)null });
                }
                membersQuery = from m in membersQuery
                               join ta in db.TrainerAssignments on m.Id equals ta.MemberId
                               where ta.TrainerId == current.TrainerId && ta.AssignedTo == null
                               select m;
            }

            if (!string.IsNullOrEmpty(q))
            {
                var pattern = $"%{q}%";
                membersQuery = membersQuery.Where(m =>
                    EF.Functions.ILike(EF.Property<string>(m, "SearchText"), pattern));
            }

            if (!string.IsNullOrEmpty(trainerFilter))
            {
                membersQuery = from m in membersQuery
                               join ta in db.TrainerAssignments on m.Id equals ta.MemberId
                               where ta.TrainerId == trainerFilter && ta.AssignedTo == null
                               select m;
            }

            var highWater = clock.UtcNow;
            string? afterId = null;
            if (!string.IsNullOrEmpty(cursorRaw))
            {
                var (_, lastId, hwIso) = ApiHelpers.DecodeCursor(cursorRaw, branchId, querySig);
                afterId = lastId;
                highWater = NodaTime.Text.InstantPattern.ExtendedIso.Parse(hwIso).Value;
            }

            membersQuery = membersQuery.Where(m => m.CreatedAt <= highWater);
            if (afterId is not null)
            {
                membersQuery = membersQuery.Where(m => string.Compare(m.Id, afterId) > 0);
            }

            var takeCount = string.IsNullOrEmpty(statusFilter) && !renewalDue ? limit + 1 : limit * 3;
            var candidates = await (string.IsNullOrEmpty(q) || !string.IsNullOrEmpty(cursorRaw)
                ? membersQuery.OrderBy(m => m.Id)
                : membersQuery)
                .Take(takeCount)
                .ToListAsync(ct);

            var ids = candidates.Select(m => m.Id).ToList();
            var memberships = ids.Count == 0
                ? []
                : await db.Memberships.AsNoTracking()
                    .Where(ms => ms.BranchId == branchId && ids.Contains(ms.MemberId))
                    .ToListAsync(ct);

            var results = new List<object>();
            string? nextLastId = null;
            foreach (var m in candidates)
            {
                var msList = memberships.Where(x => x.MemberId == m.Id).ToList();
                var derived = MembershipLifecycle.DeriveMemberAccessStatus(m.Status, msList, today);
                if (!string.IsNullOrEmpty(statusFilter) && derived != statusFilter)
                {
                    continue;
                }
                if (renewalDue)
                {
                    var activeOrExpired = msList
                        .Where(x => x.Status is "active" or "expired" && !x.CancelEffectiveDate.HasValue)
                        .OrderByDescending(x => x.EndDate)
                        .FirstOrDefault();
                    var hasRenewal = activeOrExpired is not null && msList.Any(x => x.PreviousMembershipId == activeOrExpired.Id);
                    if (activeOrExpired is null || hasRenewal || Math.Abs(NodaTime.Period.DaysBetween(today, activeOrExpired.EndDate)) > 14)
                    {
                        continue;
                    }
                }

                results.Add(new
                {
                    m.Id,
                    m.MemberCode,
                    displayName = $"{m.FirstName} {m.LastName}",
                    m.Phone,
                    accessStatus = derived,
                    m.Version,
                });
                nextLastId = m.Id;
                if (results.Count >= limit) break;
            }

            string? nextCursor = results.Count >= limit && nextLastId is not null
                ? ApiHelpers.EncodeCursor(branchId, querySig, nextLastId, nextLastId, highWater.ToString())
                : null;

            return Results.Ok(new { items = results, nextCursor });
        })
        .RequireAuthorization(AuthorizationPolicyNames.StaffAll)
        .WithName("ListMembers");

        endpoints.MapPost("/api/v1/members", async (
            CreateMemberRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(req.FirstName) || string.IsNullOrWhiteSpace(req.LastName))
            {
                throw new DomainException(ProblemTypes.ValidationError, "firstName and lastName are required.", 422);
            }

            if (req.AllowDuplicatePhone)
            {
                if (session.Role != RoleNames.Owner)
                {
                    throw new DomainException("https://forge.invalid/problems/forbidden", "Only Owners may override duplicate phone checks.", 403);
                }
                if (string.IsNullOrWhiteSpace(req.DuplicatePhoneReason))
                {
                    throw new DomainException(ProblemTypes.ValidationError, "duplicatePhoneReason is required when allowDuplicatePhone is true.", 422);
                }
            }

            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branchId = session.BranchId!;
            var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
            var normalizedPhone = PhoneNormalizer.NormalizeNullable(req.Phone, branch.DefaultCountryCode);

            if (normalizedPhone is not null && !req.AllowDuplicatePhone)
            {
                var dup = await db.Members.FirstOrDefaultAsync(
                    m => m.BranchId == branchId && m.Status != "anonymized" && m.Phone == normalizedPhone,
                    ct);
                if (dup is not null)
                {
                    throw new DomainException("https://forge.invalid/problems/duplicate-phone", $"Phone already belongs to member {dup.MemberCode}.", 409);
                }
            }

            var memberCode = await RowLockHelper.NextMemberCodeAsync(db, branchId, ct);
            var now = clock.UtcNow;
            var member = new Member
            {
                Id = $"mem_{Guid.NewGuid():N}",
                BranchId = branchId,
                MemberCode = memberCode,
                FirstName = req.FirstName.Trim(),
                LastName = req.LastName.Trim(),
                Phone = normalizedPhone,
                AllowDuplicatePhone = req.AllowDuplicatePhone,
                DuplicatePhoneReason = req.DuplicatePhoneReason?.Trim(),
                Email = req.Email?.Trim(),
                Notes = req.Notes?.Trim(),
                LegacyReference = req.LegacyReference?.Trim(),
                Status = "active",
                Version = 1,
                CreatedAt = now,
            };

            db.Members.Add(member);
            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "member.created", "member", member.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["memberCode"] = member.MemberCode });

            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            ApiHelpers.SetETag(httpContext.Response, member.Version);
            return Results.Created($"/api/v1/members/{member.Id}", new
            {
                member.Id,
                member.MemberCode,
                member.FirstName,
                member.LastName,
                member.Phone,
                member.Email,
                member.Status,
                accessStatus = "none",
                member.Version,
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("CreateMember");

        endpoints.MapGet("/api/v1/members/{id}", async (
            string id,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var current = (CurrentSessionContext)session;
            var branchId = current.BranchId!;

            var member = await db.Members.FirstOrDefaultAsync(m => m.Id == id && m.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Member not found.", 404);

            if (current.Role == RoleNames.Trainer)
            {
                var assigned = !string.IsNullOrEmpty(current.TrainerId) && await db.TrainerAssignments.AnyAsync(
                    ta => ta.BranchId == branchId && ta.MemberId == member.Id && ta.TrainerId == current.TrainerId && ta.AssignedTo == null,
                    ct);
                if (!assigned)
                {
                    throw new DomainException("https://forge.invalid/problems/not-found", "Member not found.", 404);
                }
            }

            var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
            var today = GymDay.FromUtcInstant(clock.UtcNow, branch.TimeZone);
            var memberships = await db.Memberships.Where(ms => ms.BranchId == branchId && ms.MemberId == member.Id).ToListAsync(ct);
            var derived = MembershipLifecycle.DeriveMemberAccessStatus(member.Status, memberships, today);

            var invoices = await db.Invoices.Where(i => i.BranchId == branchId && i.MemberId == member.Id && i.Status != "void").ToListAsync(ct);
            var invIds = invoices.Select(i => i.Id).ToList();
            var invAllocs = await db.PaymentAllocations.Where(a => invIds.Contains(a.InvoiceId)).SumAsync(a => (long?)a.AmountMinor, ct) ?? 0;
            var outstandingMinor = invoices.Sum(i => i.TotalMinor) - invAllocs;

            var payments = await db.Payments.Where(p => p.BranchId == branchId && p.MemberId == member.Id).ToListAsync(ct);
            var payIds = payments.Select(p => p.Id).ToList();
            var payAlloc = await db.PaymentAllocations.Where(a => payIds.Contains(a.PaymentId)).SumAsync(a => (long?)a.AmountMinor, ct) ?? 0;
            var payRef = await db.Refunds.Where(r => payIds.Contains(r.PaymentId)).SumAsync(r => (long?)r.AmountMinor, ct) ?? 0;
            var unallocatedMinor = payments.Sum(p => p.AmountMinor) - payAlloc - payRef;

            var recentAttendance = await db.Attendances
                .Where(a => a.BranchId == branchId && a.MemberId == member.Id)
                .OrderByDescending(a => a.CheckedInAt)
                .Take(10)
                .Select(a => new { a.Id, checkedInAt = a.CheckedInAt.ToString(), gymDay = a.GymDay.ToString("yyyy-MM-dd", null), a.Source })
                .ToListAsync(ct);

            var trainerHistory = await db.TrainerAssignments
                .Where(ta => ta.BranchId == branchId && ta.MemberId == member.Id)
                .OrderByDescending(ta => ta.AssignedFrom)
                .Select(ta => new { ta.Id, ta.TrainerId, assignedFrom = ta.AssignedFrom.ToString("yyyy-MM-dd", null), assignedTo = ta.AssignedTo.HasValue ? ta.AssignedTo.Value.ToString("yyyy-MM-dd", null) : null })
                .ToListAsync(ct);

            var upcomingBookings = await (
                from b in db.Bookings
                join c in db.Classes on b.ClassId equals c.Id
                where b.BranchId == branchId && b.MemberId == member.Id && (b.Status == "booked" || b.Status == "waitlisted") && c.StartsAt >= clock.UtcNow
                orderby c.StartsAt
                select new
                {
                    b.Id,
                    b.ClassId,
                    className = c.Name,
                    startsAt = c.StartsAt.ToString(),
                    b.Status,
                    b.WaitlistSeq,
                }
            ).ToListAsync(ct);

            ApiHelpers.SetETag(httpContext.Response, member.Version);
            return Results.Ok(new
            {
                member.Id,
                member.MemberCode,
                member.FirstName,
                member.LastName,
                member.Phone,
                member.Email,
                member.Notes,
                member.Status,
                accessStatus = derived,
                outstandingMinor,
                unallocatedMinor,
                currency = branch.Currency,
                memberships = memberships.Select(ms => new { ms.Id, ms.Status, startDate = ms.StartDate.ToString("yyyy-MM-dd", null), endDate = ms.EndDate.ToString("yyyy-MM-dd", null) }),
                trainerHistory,
                recentAttendance,
                upcomingBookings,
                member.Version,
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.StaffAll)
        .WithName("GetMember");

        endpoints.MapPatch("/api/v1/members/{id}", async (
            string id,
            PatchMemberRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var member = await db.Members.FirstOrDefaultAsync(m => m.Id == id && m.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Member not found.", 404);

            ApiHelpers.RequireIfMatch(httpContext.Request, member.Version);

            if (member.Status == "anonymized")
            {
                throw new DomainException("https://forge.invalid/problems/conflict", "Anonymized member cannot be edited.", 409);
            }

            if (!string.IsNullOrWhiteSpace(req.FirstName)) member.FirstName = req.FirstName.Trim();
            if (!string.IsNullOrWhiteSpace(req.LastName)) member.LastName = req.LastName.Trim();
            if (req.Email is not null) member.Email = string.IsNullOrWhiteSpace(req.Email) ? null : req.Email.Trim();
            if (req.Notes is not null) member.Notes = string.IsNullOrWhiteSpace(req.Notes) ? null : req.Notes.Trim();

            if (req.Phone is not null)
            {
                var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
                member.Phone = PhoneNormalizer.NormalizeNullable(req.Phone, branch.DefaultCountryCode);
            }

            member.Version += 1;
            AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "member.updated", "member", member.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);

            ApiHelpers.SetETag(httpContext.Response, member.Version);
            return Results.Ok(new { member.Id, member.MemberCode, member.FirstName, member.LastName, member.Phone, member.Email, member.Notes, member.Version });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("UpdateMember");

        endpoints.MapGet("/api/v1/members/{id}/history", async (
            string id,
            ForgeDbContext db,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var exists = await db.Members.AnyAsync(m => m.Id == id && m.BranchId == branchId, ct);
            if (!exists) throw new DomainException("https://forge.invalid/problems/not-found", "Member not found.", 404);

            var memberships = await db.Memberships.Where(ms => ms.BranchId == branchId && ms.MemberId == id).OrderByDescending(ms => ms.StartDate).ToListAsync(ct);
            var msIds = memberships.Select(m => m.Id).ToList();
            var events = await db.MembershipEvents
                .Where(e => e.BranchId == branchId && msIds.Contains(e.MembershipId))
                .OrderByDescending(e => e.CreatedAt)
                .Select(e => new { e.Id, e.MembershipId, e.Type, occurredOn = e.OccurredOn.ToString("yyyy-MM-dd", null), e.PayloadJson })
                .ToListAsync(ct);

            return Results.Ok(new
            {
                memberships = memberships.Select(m => new { m.Id, m.Status, startDate = m.StartDate.ToString("yyyy-MM-dd", null), endDate = m.EndDate.ToString("yyyy-MM-dd", null) }),
                events,
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("GetMemberHistory");

        endpoints.MapGet("/api/v1/members/{id}/export", async (
            string id,
            string? format,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var member = await db.Members.FirstOrDefaultAsync(m => m.Id == id && m.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Member not found.", 404);

            var memberships = await db.Memberships.Where(m => m.BranchId == branchId && m.MemberId == member.Id).ToListAsync(ct);
            var invoices = await db.Invoices.Where(i => i.BranchId == branchId && i.MemberId == member.Id).ToListAsync(ct);
            var attendance = await db.Attendances.Where(a => a.BranchId == branchId && a.MemberId == member.Id).ToListAsync(ct);

            var now = clock.UtcNow;
            AuditService.AddAuditEvent(
                db,
                now,
                session.UserId,
                session.Role!,
                "member.exported",
                "member",
                member.Id,
                branchId,
                httpContext.TraceIdentifier,
                httpContext.Connection.RemoteIpAddress?.ToString(),
                new Dictionary<string, object?>
                {
                    ["format"] = format ?? "json",
                    ["rowCount"] = memberships.Count + invoices.Count + attendance.Count,
                });
            await db.SaveChangesAsync(ct);

            if (string.Equals(format, "csv", StringComparison.OrdinalIgnoreCase))
            {
                var bytes = CsvExportWriter.WriteRows(
                    ["Category", "Id", "Detail", "Date"],
                    new[] { new[] { "Member", member.MemberCode, $"{member.FirstName} {member.LastName}", member.CreatedAt.ToString() } }
                        .Concat(memberships.Select(m => new[] { "Membership", m.Id, m.Status, $"{m.StartDate:yyyy-MM-dd}..{m.EndDate:yyyy-MM-dd}" }))
                        .Concat(invoices.Select(i => new[] { "Invoice", i.Number, $"{i.TotalMinor} {i.Currency} ({i.Status})", i.IssueDate.ToString("yyyy-MM-dd", null) }))
                        .Concat(attendance.Select(a => new[] { "Attendance", a.Id, a.Source, a.GymDay.ToString("yyyy-MM-dd", null) })));

                return Results.File(bytes, "text/csv; charset=utf-8", $"member-{member.MemberCode}.csv");
            }

            return Results.Ok(new
            {
                exportedAt = now.ToString(),
                member = new { member.Id, member.MemberCode, member.FirstName, member.LastName, member.Phone, member.Email, member.Status },
                memberships = memberships.Select(m => new { m.Id, m.Status, startDate = m.StartDate.ToString("yyyy-MM-dd", null), endDate = m.EndDate.ToString("yyyy-MM-dd", null) }),
                invoices = invoices.Select(i => new { i.Id, i.Number, i.Status, i.TotalMinor, i.Currency }),
                attendance = attendance.Select(a => new { a.Id, gymDay = a.GymDay.ToString("yyyy-MM-dd", null), a.Source }),
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("ExportMember");

        endpoints.MapGet("/api/v1/members/deletion-requests", async (
            ForgeDbContext db,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var items = await db.DeletionRequests
                .Where(d => d.BranchId == session.BranchId)
                .OrderByDescending(d => d.CreatedAt)
                .Select(d => new { d.Id, d.MemberId, d.Status, d.Reason, createdAt = d.CreatedAt.ToString() })
                .ToListAsync(ct);

            return Results.Ok(new { items });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("ListDeletionRequests");

        endpoints.MapPost("/api/v1/members/{id}/anonymize", async (
            string id,
            AnonymizeMemberRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(req.Reason))
            {
                throw new DomainException(ProblemTypes.ValidationError, "Reason is required for member anonymization.", 422);
            }

            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branchId = session.BranchId!;
            var member = await RowLockHelper.LockMemberAsync(db, branchId, id, ct);

            if (member.Status == "anonymized")
            {
                throw new DomainException("https://forge.invalid/problems/conflict", "Member is already anonymized.", 409);
            }

            var now = clock.UtcNow;
            member.FirstName = "Anonymized";
            member.LastName = "Member";
            member.Phone = null;
            member.Email = null;
            member.Notes = null;
            member.Status = "anonymized";
            member.AnonymizedAt = now;
            member.Version += 1;

            // Guardrail G-07: scrub linked portal user and revoke sessions
            var linkedUser = await db.Users.FirstOrDefaultAsync(u => u.MemberId == member.Id, ct);
            if (linkedUser is not null)
            {
                linkedUser.Status = "disabled";
                linkedUser.Email = $"anonymized+{linkedUser.Id}@anonymized.invalid";
                linkedUser.SecurityStamp = Guid.NewGuid().ToString("N");
                var sessions = await db.Sessions.Where(s => s.UserId == linkedUser.Id && s.RevokedAt == null).ToListAsync(ct);
                foreach (var s in sessions)
                {
                    s.RevokedAt = now;
                    s.RevokeReason = "member_anonymized";
                }
            }

            var pendingReq = await db.DeletionRequests.FirstOrDefaultAsync(d => d.MemberId == member.Id && d.Status == "pending", ct);
            if (pendingReq is not null)
            {
                pendingReq.Status = "approved";
                pendingReq.ReviewedByUserId = session.UserId;
                pendingReq.ReviewedAt = now;
            }

            db.PrivacyActionTombstones.Add(new PrivacyActionTombstone
            {
                Id = $"pat_{Guid.NewGuid():N}",
                BranchId = branchId,
                TargetType = "member",
                TargetId = member.Id,
                ActionType = "anonymize_member",
                EffectiveAt = now,
                ReasonCode = "owner_approved",
                CreatedBy = session.UserId!,
                CreatedAt = now,
            });

            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "member.anonymized", "member", member.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["memberId"] = member.Id });

            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return Results.Ok(new { member.Id, member.Status, member.MemberCode });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("AnonymizeMember");

        endpoints.MapPost("/api/v1/members/{id}/trainer", async (
            string id,
            AssignTrainerRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branchId = session.BranchId!;
            var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
            var today = GymDay.FromUtcInstant(clock.UtcNow, branch.TimeZone);

            var member = await RowLockHelper.LockMemberAsync(db, branchId, id, ct);
            var trainer = await db.Trainers.FirstOrDefaultAsync(t => t.Id == req.TrainerId && t.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Trainer not found.", 404);

            if (trainer.Status != "active")
            {
                throw new DomainException(ProblemTypes.ValidationError, "Inactive trainers cannot be assigned.", 422);
            }

            var open = await db.TrainerAssignments
                .Where(ta => ta.BranchId == branchId && ta.MemberId == member.Id && ta.AssignedTo == null)
                .ToListAsync(ct);

            foreach (var prior in open)
            {
                prior.AssignedTo = today;
            }

            var assignment = new TrainerAssignment
            {
                Id = $"ta_{Guid.NewGuid():N}",
                BranchId = branchId,
                MemberId = member.Id,
                TrainerId = trainer.Id,
                AssignedFrom = today,
                AssignedTo = null,
                AssignedBy = session.UserId!,
                CreatedAt = clock.UtcNow,
            };
            db.TrainerAssignments.Add(assignment);
            AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "trainer.assigned", "member", member.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["trainerId"] = trainer.Id });

            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return Results.Created($"/api/v1/members/{member.Id}", new { assignment.Id, assignment.TrainerId, assignedFrom = assignment.AssignedFrom.ToString("yyyy-MM-dd", null) });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("AssignTrainer");

        return endpoints;
    }
}
