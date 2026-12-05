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
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Phone;
using Forge.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using NodaTime.Text;

namespace Forge.Api.Endpoints;

public sealed record EnrollmentRequest(
    string? MemberId,
    CreateMemberRequest? Member,
    string PlanVersionId,
    string StartDate,
    string? TrainerId);

public sealed record RenewMembershipRequest(string PlanVersionId, string? StartDate);

public sealed record FreezeMembershipRequest(string StartDate, string PlannedResumeDate, string Reason);

public sealed record ResumeMembershipRequest(string? Reason);

public sealed record CancelMembershipRequest(string? EffectiveDate, string? Reason);

public static class EnrollmentsAndLifecycleEndpoints
{
    public static IEndpointRouteBuilder MapEnrollmentsAndLifecycleEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapPost("/api/v1/enrollments", async (
            EnrollmentRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            // Guardrail G-04: accepts either memberId or new member creation fields (not both)
            if ((string.IsNullOrWhiteSpace(req.MemberId) && req.Member is null) ||
                (!string.IsNullOrWhiteSpace(req.MemberId) && req.Member is not null))
            {
                throw new DomainException(ProblemTypes.ValidationError, "Provide either memberId or member details (not both).", 422);
            }

            var parsedStart = LocalDatePattern.Iso.Parse(req.StartDate);
            if (!parsedStart.Success)
            {
                throw new DomainException(ProblemTypes.ValidationError, "Invalid startDate (YYYY-MM-DD).", 422);
            }

            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branchId = session.BranchId!;
            var userId = session.UserId!;
            var idemKey = httpContext.Request.Headers["Idempotency-Key"].ToString();
            var now = clock.UtcNow;

            var replay = await IdempotencyService.BeginOrReplayAsync(db, branchId, userId, idemKey, "POST", "/api/v1/enrollments", req, now, ct);
            if (replay is not null)
            {
                await tx.CommitAsync(ct);
                return Results.Content(replay.BodyJson, "application/json", statusCode: replay.StatusCode);
            }

            var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
            var today = GymDay.FromUtcInstant(now, branch.TimeZone);
            var startDate = parsedStart.Value;

            var pvJoin = await (
                from pv in db.PlanVersions
                join p in db.Plans on pv.PlanId equals p.Id
                where pv.Id == req.PlanVersionId && p.BranchId == branchId
                select new { Plan = p, Version = pv }
            ).FirstOrDefaultAsync(ct) ?? throw new DomainException("https://forge.invalid/problems/not-found", "Plan version not found.", 404);

            if (!pvJoin.Plan.Active)
            {
                throw new DomainException(ProblemTypes.ValidationError, "Archived plan cannot be selected for new enrollments.", 422);
            }

            Member member;
            if (!string.IsNullOrWhiteSpace(req.MemberId))
            {
                member = await RowLockHelper.LockMemberAsync(db, branchId, req.MemberId, ct);
                if (member.Status == "anonymized")
                {
                    throw new DomainException("https://forge.invalid/problems/conflict", "Anonymized members cannot be enrolled.", 409);
                }
                await MembershipLifecycleService.ReconcileMemberThroughTodayAsync(db, branchId, branch.TimeZone, member.Id, today, now, ct);
            }
            else
            {
                var mReq = req.Member!;
                if (string.IsNullOrWhiteSpace(mReq.FirstName) || string.IsNullOrWhiteSpace(mReq.LastName))
                {
                    throw new DomainException(ProblemTypes.ValidationError, "Member firstName and lastName are required.", 422);
                }
                if (mReq.AllowDuplicatePhone)
                {
                    if (session.Role != RoleNames.Owner)
                    {
                        throw new DomainException("https://forge.invalid/problems/forbidden", "Only Owner can override duplicate phone restriction.", 403);
                    }
                    if (string.IsNullOrWhiteSpace(mReq.DuplicatePhoneReason))
                    {
                        throw new DomainException(ProblemTypes.ValidationError, "duplicatePhoneReason is required when overriding duplicate phone.", 422);
                    }
                }
                var phone = PhoneNormalizer.NormalizeNullable(mReq.Phone, branch.DefaultCountryCode);
                if (phone is not null && !mReq.AllowDuplicatePhone)
                {
                    var dup = await db.Members.FirstOrDefaultAsync(m => m.BranchId == branchId && m.Status != "anonymized" && m.Phone == phone, ct);
                    if (dup is not null) throw new DomainException("https://forge.invalid/problems/duplicate-phone", $"Phone belongs to {dup.MemberCode}.", 409);
                }
                var code = await RowLockHelper.NextMemberCodeAsync(db, branchId, ct);
                member = new Member
                {
                    Id = $"mem_{Guid.NewGuid():N}",
                    BranchId = branchId,
                    MemberCode = code,
                    FirstName = mReq.FirstName.Trim(),
                    LastName = mReq.LastName.Trim(),
                    Phone = phone,
                    AllowDuplicatePhone = mReq.AllowDuplicatePhone,
                    DuplicatePhoneReason = mReq.DuplicatePhoneReason?.Trim(),
                    Email = mReq.Email?.Trim(),
                    Notes = mReq.Notes?.Trim(),
                    LegacyReference = mReq.LegacyReference?.Trim(),
                    Status = "active",
                    Version = 1,
                    CreatedAt = now,
                };
                db.Members.Add(member);
            }

            var endDate = startDate.PlusDays(pvJoin.Version.DurationDays - 1);
            var overlap = await db.Memberships.FirstOrDefaultAsync(
                m => m.BranchId == branchId && m.MemberId == member.Id && m.Status != "cancelled" &&
                     m.StartDate <= endDate && m.EndDate >= startDate,
                ct);
            if (overlap is not null)
            {
                throw new DomainException("https://forge.invalid/problems/membership-overlap", $"Membership overlaps existing range {overlap.StartDate:yyyy-MM-dd} to {overlap.EndDate:yyyy-MM-dd}.", 409);
            }

            var ms = new Membership
            {
                Id = $"ms_{Guid.NewGuid():N}",
                BranchId = branchId,
                MemberId = member.Id,
                PlanVersionId = pvJoin.Version.Id,
                StartDate = startDate,
                EndDate = endDate,
                Status = startDate > today ? "scheduled" : "active",
                PriceMinor = pvJoin.Version.PriceMinor,
                Currency = pvJoin.Version.Currency,
                CreatedBy = userId,
                CreatedAt = now,
            };
            db.Memberships.Add(ms);

            if (!string.IsNullOrWhiteSpace(req.TrainerId))
            {
                var tr = await db.Trainers.FirstOrDefaultAsync(t => t.Id == req.TrainerId && t.BranchId == branchId, ct)
                    ?? throw new DomainException("https://forge.invalid/problems/not-found", "Trainer not found.", 404);
                if (tr.Status != "active") throw new DomainException(ProblemTypes.ValidationError, "Inactive trainer cannot be assigned.", 422);

                var openTa = await db.TrainerAssignments.Where(ta => ta.MemberId == member.Id && ta.AssignedTo == null).ToListAsync(ct);
                foreach (var prior in openTa) prior.AssignedTo = today;
                db.TrainerAssignments.Add(new TrainerAssignment
                {
                    Id = $"ta_{Guid.NewGuid():N}",
                    BranchId = branchId,
                    MemberId = member.Id,
                    TrainerId = tr.Id,
                    AssignedFrom = today,
                    AssignedBy = userId,
                    CreatedAt = now,
                });
            }

            var invNum = await RowLockHelper.NextInvoiceNumberAsync(db, branch, today, ct);
            var invoice = new Invoice
            {
                Id = $"inv_{Guid.NewGuid():N}",
                BranchId = branchId,
                MemberId = member.Id,
                MembershipId = ms.Id,
                Number = invNum,
                IssueDate = today,
                DueDate = today.PlusDays(7),
                Status = "open",
                TotalMinor = pvJoin.Version.PriceMinor,
                Currency = pvJoin.Version.Currency,
                Version = 1,
                CreatedBy = userId,
                CreatedAt = now,
            };
            db.Invoices.Add(invoice);
            db.InvoiceLines.Add(new InvoiceLine
            {
                Id = $"il_{Guid.NewGuid():N}",
                InvoiceId = invoice.Id,
                Description = $"{pvJoin.Plan.Name} (v{pvJoin.Version.VersionNo})",
                Quantity = 1,
                UnitPriceMinor = pvJoin.Version.PriceMinor,
                AmountMinor = pvJoin.Version.PriceMinor,
                PlanVersionId = pvJoin.Version.Id,
            });

            await MembershipLifecycleService.AppendEventIdempotentAsync(db, branchId, ms.Id, "created", startDate, userId, now, ct);
            AuditService.AddAuditEvent(db, now, userId, session.Role!, "enrollment.created", "membership", ms.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["memberId"] = member.Id, ["invoiceNumber"] = invoice.Number });

            var payload = new
            {
                member = new { member.Id, member.MemberCode },
                membership = new { ms.Id, startDate = ms.StartDate.ToString("yyyy-MM-dd", null), endDate = ms.EndDate.ToString("yyyy-MM-dd", null), ms.Status },
                invoice = new { invoice.Id, invoice.Number, invoice.TotalMinor, invoice.Currency, invoice.Status },
            };

            await db.SaveChangesAsync(ct);
            await IdempotencyService.CompleteAsync(db, branchId, userId, idemKey, 201, payload, ct);
            await tx.CommitAsync(ct);

            return Results.Created($"/api/v1/members/{member.Id}", payload);
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("CreateEnrollment");

        endpoints.MapPost("/api/v1/memberships/{id}/renew", async (
            string id,
            RenewMembershipRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branchId = session.BranchId!;
            var userId = session.UserId!;
            var idemKey = httpContext.Request.Headers["Idempotency-Key"].ToString();
            var now = clock.UtcNow;

            var replay = await IdempotencyService.BeginOrReplayAsync(db, branchId, userId, idemKey, "POST", $"/api/v1/memberships/{id}/renew", req, now, ct);
            if (replay is not null)
            {
                await tx.CommitAsync(ct);
                return Results.Content(replay.BodyJson, "application/json", statusCode: replay.StatusCode);
            }

            var prev = await db.Memberships
                .FromSqlInterpolated($"SELECT * FROM memberships WHERE id = {id} AND branch_id = {branchId} FOR UPDATE")
                .FirstOrDefaultAsync(ct) ?? throw new DomainException("https://forge.invalid/problems/not-found", "Membership not found.", 404);

            var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
            var today = GymDay.FromUtcInstant(now, branch.TimeZone);
            await MembershipLifecycleService.ReconcileMemberThroughTodayAsync(db, branchId, branch.TimeZone, prev.MemberId, today, now, ct);

            // Check existing renewal for idempotency / concurrency (AC-068)
            var existingRenewal = await db.Memberships.FirstOrDefaultAsync(m => m.PreviousMembershipId == prev.Id, ct);
            if (existingRenewal is not null)
            {
                var existingInv = await db.Invoices.FirstAsync(i => i.MembershipId == existingRenewal.Id, ct);
                var existingPayload = new
                {
                    membership = new { existingRenewal.Id, startDate = existingRenewal.StartDate.ToString("yyyy-MM-dd", null), endDate = existingRenewal.EndDate.ToString("yyyy-MM-dd", null), existingRenewal.Status },
                    invoice = new { existingInv.Id, existingInv.Number, existingInv.TotalMinor, existingInv.Currency, existingInv.Status },
                };
                await IdempotencyService.CompleteAsync(db, branchId, userId, idemKey, 201, existingPayload, ct);
                await tx.CommitAsync(ct);
                return Results.Created($"/api/v1/members/{prev.MemberId}", existingPayload);
            }

            // Ensure target is member's most recent non-cancelled membership
            var hasNewer = await db.Memberships.AnyAsync(
                m => m.BranchId == branchId && m.MemberId == prev.MemberId && m.Status != "cancelled" && m.StartDate > prev.StartDate,
                ct);
            if (hasNewer)
            {
                throw new DomainException("https://forge.invalid/problems/renewal-not-allowed", "Only the most recent non-cancelled membership can be renewed.", 409);
            }

            var pvJoin = await (
                from pv in db.PlanVersions
                join p in db.Plans on pv.PlanId equals p.Id
                where pv.Id == req.PlanVersionId && p.BranchId == branchId
                select new { Plan = p, Version = pv }
            ).FirstOrDefaultAsync(ct) ?? throw new DomainException("https://forge.invalid/problems/not-found", "Plan version not found.", 404);

            if (!pvJoin.Plan.Active)
            {
                throw new DomainException(ProblemTypes.ValidationError, "Archived plan cannot be used for renewal.", 422);
            }

            var computedStart = MembershipLifecycle.ComputeRenewalStartDate(prev, today);
            var startDate = !string.IsNullOrWhiteSpace(req.StartDate)
                ? LocalDatePattern.Iso.Parse(req.StartDate).Value
                : computedStart;
            if (startDate < computedStart)
            {
                throw new DomainException(ProblemTypes.ValidationError, $"Renewal startDate cannot precede {computedStart:yyyy-MM-dd}.", 422);
            }

            var endDate = startDate.PlusDays(pvJoin.Version.DurationDays - 1);
            var ms = new Membership
            {
                Id = $"ms_{Guid.NewGuid():N}",
                BranchId = branchId,
                MemberId = prev.MemberId,
                PlanVersionId = pvJoin.Version.Id,
                PreviousMembershipId = prev.Id,
                StartDate = startDate,
                EndDate = endDate,
                Status = startDate > today ? "scheduled" : "active",
                PriceMinor = pvJoin.Version.PriceMinor,
                Currency = pvJoin.Version.Currency,
                CreatedBy = userId,
                CreatedAt = now,
            };
            db.Memberships.Add(ms);

            var invNum = await RowLockHelper.NextInvoiceNumberAsync(db, branch, today, ct);
            var invoice = new Invoice
            {
                Id = $"inv_{Guid.NewGuid():N}",
                BranchId = branchId,
                MemberId = prev.MemberId,
                MembershipId = ms.Id,
                Number = invNum,
                IssueDate = today,
                DueDate = today.PlusDays(7),
                Status = "open",
                TotalMinor = pvJoin.Version.PriceMinor,
                Currency = pvJoin.Version.Currency,
                Version = 1,
                CreatedBy = userId,
                CreatedAt = now,
            };
            db.Invoices.Add(invoice);
            db.InvoiceLines.Add(new InvoiceLine
            {
                Id = $"il_{Guid.NewGuid():N}",
                InvoiceId = invoice.Id,
                Description = $"Renewal: {pvJoin.Plan.Name} (v{pvJoin.Version.VersionNo})",
                Quantity = 1,
                UnitPriceMinor = pvJoin.Version.PriceMinor,
                AmountMinor = pvJoin.Version.PriceMinor,
                PlanVersionId = pvJoin.Version.Id,
            });

            await MembershipLifecycleService.AppendEventIdempotentAsync(db, branchId, ms.Id, "renewed", startDate, userId, now, ct);
            AuditService.AddAuditEvent(db, now, userId, session.Role!, "membership.renewed", "membership", ms.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["previousMembershipId"] = prev.Id, ["invoiceNumber"] = invoice.Number });

            var payload = new
            {
                membership = new { ms.Id, startDate = ms.StartDate.ToString("yyyy-MM-dd", null), endDate = ms.EndDate.ToString("yyyy-MM-dd", null), ms.Status },
                invoice = new { invoice.Id, invoice.Number, invoice.TotalMinor, invoice.Currency, invoice.Status },
            };

            await db.SaveChangesAsync(ct);
            await IdempotencyService.CompleteAsync(db, branchId, userId, idemKey, 201, payload, ct);
            await tx.CommitAsync(ct);

            return Results.Created($"/api/v1/members/{prev.MemberId}", payload);
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("RenewMembership");

        endpoints.MapPost("/api/v1/memberships/{id}/freeze", async (
            string id,
            FreezeMembershipRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var parsedStart = LocalDatePattern.Iso.Parse(req.StartDate);
            var parsedResume = LocalDatePattern.Iso.Parse(req.PlannedResumeDate);
            if (!parsedStart.Success || !parsedResume.Success)
            {
                throw new DomainException(ProblemTypes.ValidationError, "Valid ISO dates required for startDate and plannedResumeDate.", 422);
            }

            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branchId = session.BranchId!;
            var now = clock.UtcNow;
            var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
            var today = GymDay.FromUtcInstant(now, branch.TimeZone);

            var ms = await db.Memberships
                .FromSqlInterpolated($"SELECT * FROM memberships WHERE id = {id} AND branch_id = {branchId} FOR UPDATE")
                .FirstOrDefaultAsync(ct) ?? throw new DomainException("https://forge.invalid/problems/not-found", "Membership not found.", 404);

            await MembershipLifecycleService.ReconcileMemberThroughTodayAsync(db, branchId, branch.TimeZone, ms.MemberId, today, now, ct);

            var pv = await db.PlanVersions.FirstAsync(p => p.Id == ms.PlanVersionId, ct);
            var allMs = await db.Memberships.Where(m => m.BranchId == branchId && m.MemberId == ms.MemberId).ToListAsync(ct);
            var msFreezes = await db.Freezes.Where(f => f.BranchId == branchId && f.MembershipId == ms.Id).ToListAsync(ct);

            MembershipLifecycle.ValidateFreezeRequest(ms, pv, allMs, msFreezes, parsedStart.Value, parsedResume.Value, today, req.Reason);

            var activateNow = parsedStart.Value == today;
            var remainingDays = activateNow ? MembershipLifecycle.ComputeRemainingDays(ms.EndDate, parsedStart.Value) : 0;

            var freeze = new Freeze
            {
                Id = $"frz_{Guid.NewGuid():N}",
                BranchId = branchId,
                MembershipId = ms.Id,
                StartDate = parsedStart.Value,
                PlannedResumeDate = parsedResume.Value,
                RemainingDays = remainingDays,
                Status = activateNow ? "active" : "scheduled",
                Reason = req.Reason.Trim(),
                CreatedBy = session.UserId!,
                CreatedAt = now,
            };
            db.Freezes.Add(freeze);

            if (activateNow)
            {
                ms.Status = "frozen";
            }

            await MembershipLifecycleService.AppendEventIdempotentAsync(db, branchId, ms.Id, activateNow ? "frozen" : "freeze_scheduled", parsedStart.Value, session.UserId, now, ct);
            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "membership.freeze", "membership", ms.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());

            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return Results.Created($"/api/v1/members/{ms.MemberId}", new
            {
                freeze.Id,
                freeze.Status,
                startDate = freeze.StartDate.ToString("yyyy-MM-dd", null),
                plannedResumeDate = freeze.PlannedResumeDate.ToString("yyyy-MM-dd", null),
                freeze.RemainingDays,
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("FreezeMembership");

        endpoints.MapPost("/api/v1/memberships/{id}/resume", async (
            string id,
            ResumeMembershipRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branchId = session.BranchId!;
            var now = clock.UtcNow;
            var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
            var today = GymDay.FromUtcInstant(now, branch.TimeZone);

            var ms = await db.Memberships
                .FromSqlInterpolated($"SELECT * FROM memberships WHERE id = {id} AND branch_id = {branchId} FOR UPDATE")
                .FirstOrDefaultAsync(ct) ?? throw new DomainException("https://forge.invalid/problems/not-found", "Membership not found.", 404);

            await MembershipLifecycleService.ReconcileMemberThroughTodayAsync(db, branchId, branch.TimeZone, ms.MemberId, today, now, ct);

            var freeze = await db.Freezes.FirstOrDefaultAsync(f => f.MembershipId == ms.Id && f.Status == "active", ct);
            if (ms.Status != "frozen" || freeze is null)
            {
                throw new DomainException("https://forge.invalid/problems/conflict", "Membership does not have an active freeze to resume.", 409);
            }

            var oldEnd = ms.EndDate;
            var newEnd = MembershipLifecycle.ComputeResumedEndDate(today, freeze.RemainingDays);
            freeze.ResumedOn = today;
            freeze.NewEndDate = newEnd;
            freeze.Status = "resumed";
            ms.Status = "active";
            ms.EndDate = newEnd;

            await MembershipLifecycleService.AppendEventIdempotentAsync(
                db,
                branchId,
                ms.Id,
                "resumed",
                today,
                session.UserId,
                now,
                ct,
                JsonSerializer.Serialize(new { oldEndDate = oldEnd.ToString("yyyy-MM-dd", null), newEndDate = newEnd.ToString("yyyy-MM-dd", null) }));
            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "membership.resumed", "membership", ms.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());

            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return Results.Ok(new
            {
                membership = new { ms.Id, ms.Status, endDate = ms.EndDate.ToString("yyyy-MM-dd", null) },
                freeze = new { freeze.Id, freeze.Status, resumedOn = freeze.ResumedOn?.ToString("yyyy-MM-dd", null), newEndDate = freeze.NewEndDate?.ToString("yyyy-MM-dd", null) },
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("ResumeMembership");

        endpoints.MapPost("/api/v1/memberships/{id}/freezes/{freezeId}/cancel", async (
            string id,
            string freezeId,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var freeze = await db.Freezes.FirstOrDefaultAsync(f => f.Id == freezeId && f.MembershipId == id && f.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Freeze not found.", 404);

            if (freeze.Status != "scheduled")
            {
                throw new DomainException("https://forge.invalid/problems/conflict", "Only scheduled freezes can be cancelled.", 409);
            }

            freeze.Status = "cancelled";
            await MembershipLifecycleService.AppendEventIdempotentAsync(db, branchId, id, "freeze_cancelled", freeze.StartDate, session.UserId, clock.UtcNow, ct);
            AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "freeze.cancelled", "freeze", freeze.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);
            return Results.Ok(new { freeze.Id, freeze.Status });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("CancelScheduledFreeze");

        endpoints.MapPost("/api/v1/memberships/{id}/cancel", async (
            string id,
            CancelMembershipRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branchId = session.BranchId!;
            var now = clock.UtcNow;
            var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
            var today = GymDay.FromUtcInstant(now, branch.TimeZone);

            var ms = await db.Memberships
                .FromSqlInterpolated($"SELECT * FROM memberships WHERE id = {id} AND branch_id = {branchId} FOR UPDATE")
                .FirstOrDefaultAsync(ct) ?? throw new DomainException("https://forge.invalid/problems/not-found", "Membership not found.", 404);

            if (ms.Status is "cancelled" or "expired")
            {
                throw new DomainException("https://forge.invalid/problems/conflict", "Membership is already terminal.", 409);
            }

            var effective = !string.IsNullOrWhiteSpace(req.EffectiveDate)
                ? LocalDatePattern.Iso.Parse(req.EffectiveDate).Value
                : today;

            if (effective <= today)
            {
                ms.Status = "cancelled";
                ms.EndDate = MembershipLifecycle.ComputeCancelledEndDate(ms, effective);

                var openFreezes = await db.Freezes.Where(f => f.MembershipId == ms.Id && (f.Status == "scheduled" || f.Status == "active")).ToListAsync(ct);
                foreach (var fr in openFreezes) fr.Status = "cancelled";

                var futureBookings = await (
                    from b in db.Bookings
                    join c in db.Classes on b.ClassId equals c.Id
                    where b.BranchId == branchId && b.MemberId == ms.MemberId && (b.Status == "booked" || b.Status == "waitlisted") && c.StartsAt >= now
                    select b
                ).ToListAsync(ct);
                foreach (var bk in futureBookings) { bk.Status = "cancelled"; bk.CancelledAt = now; }

                await MembershipLifecycleService.AppendEventIdempotentAsync(db, branchId, ms.Id, "cancelled", effective, session.UserId, now, ct);
            }
            else
            {
                ms.CancelEffectiveDate = effective;
                await MembershipLifecycleService.AppendEventIdempotentAsync(db, branchId, ms.Id, "cancel_scheduled", effective, session.UserId, now, ct);
            }

            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "membership.cancel", "membership", ms.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return Results.Ok(new
            {
                ms.Id,
                ms.Status,
                endDate = ms.EndDate.ToString("yyyy-MM-dd", null),
                cancelEffectiveDate = ms.CancelEffectiveDate?.ToString("yyyy-MM-dd", null),
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("CancelMembership");

        return endpoints;
    }
}
