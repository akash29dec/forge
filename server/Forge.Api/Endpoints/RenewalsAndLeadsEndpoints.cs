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

public sealed record CreateFollowUpRequest(string Outcome, string Note, string? FollowUpOn, bool ClosePreviousOpen = true);

public sealed record CreateLeadRequest(
    string FirstName,
    string LastName,
    string Phone,
    string? Email,
    string Source = "walk_in",
    string? FollowUpOn = null);

public sealed record PatchLeadRequest(
    string? FirstName,
    string? LastName,
    string? Phone,
    string? Email,
    string? Source,
    string? FollowUpOn);

public sealed record LeadStageRequest(string Stage, string? LostReason, string? TrialAt);

public sealed record LeadActivityRequest(string Type, string Note);

public sealed record ConvertLeadRequest(string? ConfirmExistingMemberId, string? PlanVersionId, string? StartDate);

public static class RenewalsAndLeadsEndpoints
{
    public static IEndpointRouteBuilder MapRenewalsAndLeadsEndpoints(this IEndpointRouteBuilder endpoints)
    {
        // AC-067: Renewals due within D-06 window (+/- 14 days by default)
        endpoints.MapGet("/api/v1/renewals", async (
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateAllowedQueryParams(httpContext.Request, "window", "cursor", "limit");
            var limit = ApiHelpers.ParseLimit(httpContext.Request);
            var window = httpContext.Request.Query.TryGetValue("window", out var wRaw) && int.TryParse(wRaw.ToString(), out var wVal) && wVal > 0 && wVal <= 60
                ? wVal
                : 14;

            var branchId = session.BranchId!;
            var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
            var today = GymDay.FromUtcInstant(clock.UtcNow, branch.TimeZone);
            var minEnd = today.PlusDays(-window);
            var maxEnd = today.PlusDays(window);

            var candidates = await db.Memberships
                .Where(m => m.BranchId == branchId &&
                            (m.Status == "active" || m.Status == "expired") &&
                            !m.CancelEffectiveDate.HasValue &&
                            m.EndDate >= minEnd &&
                            m.EndDate <= maxEnd)
                .OrderBy(m => m.EndDate)
                .ToListAsync(ct);

            var candIds = candidates.Select(c => c.Id).ToList();
            var renewedIds = await db.Memberships
                .Where(m => m.BranchId == branchId && m.PreviousMembershipId != null && candIds.Contains(m.PreviousMembershipId))
                .Select(m => m.PreviousMembershipId!)
                .ToListAsync(ct);
            var renewedSet = renewedIds.ToHashSet(StringComparer.Ordinal);

            var filtered = candidates.Where(c => !renewedSet.Contains(c.Id)).Take(limit).ToList();
            var memIds = filtered.Select(c => c.MemberId).Distinct().ToList();
            var members = await db.Members.Where(m => memIds.Contains(m.Id) && m.Status != "anonymized").ToDictionaryAsync(m => m.Id, ct);
            var openFollowUps = await db.RenewalFollowUps
                .Where(f => f.BranchId == branchId && candIds.Contains(f.MembershipId) && f.Status == "open")
                .ToDictionaryAsync(f => f.MembershipId, ct);

            var items = filtered
                .Where(ms => members.ContainsKey(ms.MemberId))
                .Select(ms =>
                {
                    var mem = members[ms.MemberId];
                    openFollowUps.TryGetValue(ms.Id, out var fu);
                    return new
                    {
                        membershipId = ms.Id,
                        memberId = mem.Id,
                        mem.MemberCode,
                        memberName = $"{mem.FirstName} {mem.LastName}",
                        startDate = ms.StartDate.ToString("yyyy-MM-dd", null),
                        endDate = ms.EndDate.ToString("yyyy-MM-dd", null),
                        ms.Status,
                        openFollowUp = fu is null ? null : new { fu.Id, fu.Outcome, fu.Note, followUpOn = fu.FollowUpOn?.ToString("yyyy-MM-dd", null) },
                    };
                });

            return Results.Ok(new { items, nextCursor = (string?)null });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("ListRenewals");

        // AC-069: Only one open follow-up per membership enforced via partial unique index
        endpoints.MapPost("/api/v1/memberships/{id}/follow-ups", async (
            string id,
            CreateFollowUpRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(req.Outcome))
            {
                throw new DomainException(ProblemTypes.ValidationError, "Outcome is required.", 422);
            }

            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branchId = session.BranchId!;
            var ms = await db.Memberships
                .FromSqlInterpolated($"SELECT * FROM memberships WHERE id = {id} AND branch_id = {branchId} FOR UPDATE")
                .FirstOrDefaultAsync(ct) ?? throw new DomainException("https://forge.invalid/problems/not-found", "Membership not found.", 404);

            var now = clock.UtcNow;
            if (!req.ClosePreviousOpen)
            {
                // Intentionally insert directly so existing open follow-up hits partial unique index 409 (AC-069)
            }
            else
            {
                var openPrev = await db.RenewalFollowUps.FirstOrDefaultAsync(f => f.MembershipId == ms.Id && f.Status == "open", ct);
                if (openPrev is not null)
                {
                    openPrev.Status = "closed";
                    openPrev.ClosedAt = now;
                    await db.SaveChangesAsync(ct);
                }
            }

            LocalDate? followUpOn = null;
            if (!string.IsNullOrWhiteSpace(req.FollowUpOn))
            {
                var parsed = LocalDatePattern.Iso.Parse(req.FollowUpOn);
                if (!parsed.Success) throw new DomainException(ProblemTypes.ValidationError, "Invalid followUpOn date.", 422);
                followUpOn = parsed.Value;
            }

            var fu = new RenewalFollowUp
            {
                Id = $"fu_{Guid.NewGuid():N}",
                BranchId = branchId,
                MembershipId = ms.Id,
                Status = req.Outcome is "will_renew" or "contacted" ? "open" : "closed",
                Outcome = req.Outcome.Trim(),
                Note = req.Note?.Trim() ?? string.Empty,
                FollowUpOn = followUpOn,
                CreatedBy = session.UserId!,
                CreatedAt = now,
                ClosedAt = req.Outcome is "will_renew" or "contacted" ? null : now,
            };
            db.RenewalFollowUps.Add(fu);
            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "renewal.follow_up_created", "membership", ms.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());

            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return Results.Created($"/api/v1/renewals", new { fu.Id, fu.MembershipId, fu.Status, fu.Outcome, fu.Note });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("CreateRenewalFollowUp");

        endpoints.MapPost("/api/v1/memberships/{id}/follow-ups/{followUpId}/close", async (
            string id,
            string followUpId,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var fu = await db.RenewalFollowUps.FirstOrDefaultAsync(
                f => f.Id == followUpId && f.MembershipId == id && f.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Follow-up not found.", 404);

            if (fu.Status == "closed")
            {
                return Results.Ok(new { fu.Id, fu.MembershipId, fu.Status, closedAt = fu.ClosedAt?.ToString() });
            }

            var now = clock.UtcNow;
            fu.Status = "closed";
            fu.ClosedAt = now;
            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "renewal.follow_up_closed", "renewal_follow_up", fu.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);

            return Results.Ok(new { fu.Id, fu.MembershipId, fu.Status, closedAt = fu.ClosedAt?.ToString() });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("CloseRenewalFollowUp");

        // Leads CRM (AC-089, AC-090, AC-091, AC-092, AC-011)
        endpoints.MapGet("/api/v1/leads", async (
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateAllowedQueryParams(httpContext.Request, "stage", "source", "ownerId", "followUpDue", "cursor", "limit");
            var limit = ApiHelpers.ParseLimit(httpContext.Request);
            var branchId = session.BranchId!;

            var query = db.Leads.Where(l => l.BranchId == branchId);
            if (httpContext.Request.Query.TryGetValue("stage", out var st) && !string.IsNullOrWhiteSpace(st))
                query = query.Where(l => l.Stage == st.ToString());
            if (httpContext.Request.Query.TryGetValue("source", out var src) && !string.IsNullOrWhiteSpace(src))
                query = query.Where(l => l.Source == src.ToString());
            if (httpContext.Request.Query.TryGetValue("ownerId", out var ow) && !string.IsNullOrWhiteSpace(ow))
                query = query.Where(l => l.OwnerUserId == ow.ToString());
            if (string.Equals(httpContext.Request.Query["followUpDue"].ToString(), "true", StringComparison.OrdinalIgnoreCase))
            {
                var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
                var today = GymDay.FromUtcInstant(clock.UtcNow, branch.TimeZone);
                query = query.Where(l => l.FollowUpOn != null && l.FollowUpOn <= today && l.Stage != "won" && l.Stage != "lost");
            }

            var leads = await query.OrderByDescending(l => l.CreatedAt).Take(limit).ToListAsync(ct);
            var stageCounts = await db.Leads
                .Where(l => l.BranchId == branchId)
                .GroupBy(l => l.Stage)
                .Select(g => new { Stage = g.Key, Count = g.Count() })
                .ToDictionaryAsync(x => x.Stage, x => x.Count, ct);

            var items = leads.Select(l => new
            {
                l.Id,
                l.FirstName,
                l.LastName,
                l.Phone,
                l.Email,
                l.Source,
                l.Stage,
                followUpOn = l.FollowUpOn?.ToString("yyyy-MM-dd", null),
                l.OwnerUserId,
                l.ConvertedMemberId,
                l.Version,
            });

            return Results.Ok(new { items, funnel = stageCounts, nextCursor = (string?)null });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("ListLeads");

        endpoints.MapGet("/api/v1/leads/{id}", async (
            string id,
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var l = await db.Leads.FirstOrDefaultAsync(x => x.Id == id && x.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Lead not found.", 404);

            var activities = await db.LeadActivities
                .Where(a => a.BranchId == branchId && a.LeadId == l.Id)
                .OrderByDescending(a => a.OccurredAt)
                .Select(a => new { a.Id, a.Type, a.Note, occurredAt = a.OccurredAt.ToString(), a.ActorUserId })
                .ToListAsync(ct);

            var matchingMembers = await db.Members
                .Where(m => m.BranchId == branchId && m.Phone == l.Phone && m.Status != "anonymized")
                .Select(m => new { m.Id, m.MemberCode, displayName = $"{m.FirstName} {m.LastName}" })
                .ToListAsync(ct);

            ApiHelpers.SetETag(httpContext.Response, l.Version);
            return Results.Ok(new
            {
                l.Id,
                l.FirstName,
                l.LastName,
                l.Phone,
                l.Email,
                l.Source,
                l.Stage,
                trialAt = l.TrialAt?.ToString(),
                followUpOn = l.FollowUpOn?.ToString("yyyy-MM-dd", null),
                l.OwnerUserId,
                l.LostReason,
                l.ConvertedMemberId,
                l.Version,
                activities,
                matchingExistingMembers = matchingMembers,
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("GetLead");

        endpoints.MapPost("/api/v1/leads", async (
            CreateLeadRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(req.FirstName) || string.IsNullOrWhiteSpace(req.LastName) || string.IsNullOrWhiteSpace(req.Phone))
            {
                throw new DomainException(ProblemTypes.ValidationError, "firstName, lastName, and phone are required.", 422);
            }

            var branchId = session.BranchId!;
            var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
            var normalizedPhone = PhoneNormalizer.NormalizeNullable(req.Phone, branch.DefaultCountryCode)
                ?? throw new DomainException(ProblemTypes.ValidationError, "Valid phone number is required.", 422);

            LocalDate? followUpOn = null;
            if (!string.IsNullOrWhiteSpace(req.FollowUpOn))
            {
                var p = LocalDatePattern.Iso.Parse(req.FollowUpOn);
                if (!p.Success) throw new DomainException(ProblemTypes.ValidationError, "Invalid followUpOn date.", 422);
                followUpOn = p.Value;
            }

            var now = clock.UtcNow;
            var lead = new Lead
            {
                Id = $"ld_{Guid.NewGuid():N}",
                BranchId = branchId,
                FirstName = req.FirstName.Trim(),
                LastName = req.LastName.Trim(),
                Phone = normalizedPhone,
                Email = string.IsNullOrWhiteSpace(req.Email) ? null : req.Email.Trim(),
                Source = string.IsNullOrWhiteSpace(req.Source) ? "walk_in" : req.Source.Trim(),
                Stage = "new",
                FollowUpOn = followUpOn,
                OwnerUserId = session.UserId!,
                Version = 1,
                CreatedAt = now,
            };
            db.Leads.Add(lead);
            db.LeadActivities.Add(new LeadActivity
            {
                Id = $"la_{Guid.NewGuid():N}",
                BranchId = branchId,
                LeadId = lead.Id,
                Type = "created",
                Note = $"Stage: new ({lead.Source})",
                OccurredAt = now,
                ActorUserId = session.UserId!,
            });
            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "lead.created", "lead", lead.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);

            ApiHelpers.SetETag(httpContext.Response, lead.Version);
            return Results.Created($"/api/v1/leads/{lead.Id}", new { lead.Id, lead.FirstName, lead.LastName, lead.Phone, lead.Stage, lead.Version });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("CreateLead");

        endpoints.MapPatch("/api/v1/leads/{id}", async (
            string id,
            PatchLeadRequest req,
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var lead = await db.Leads.FirstOrDefaultAsync(l => l.Id == id && l.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Lead not found.", 404);
            ApiHelpers.RequireIfMatch(httpContext.Request, lead.Version);

            if (req.FirstName is not null) lead.FirstName = req.FirstName.Trim();
            if (req.LastName is not null) lead.LastName = req.LastName.Trim();
            if (req.Email is not null) lead.Email = string.IsNullOrWhiteSpace(req.Email) ? null : req.Email.Trim();
            if (req.Source is not null) lead.Source = req.Source.Trim();
            if (req.Phone is not null)
            {
                var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
                lead.Phone = PhoneNormalizer.NormalizeNullable(req.Phone, branch.DefaultCountryCode)
                    ?? throw new DomainException(ProblemTypes.ValidationError, "Valid phone number is required.", 422);
            }
            if (req.FollowUpOn is not null)
            {
                var p = LocalDatePattern.Iso.Parse(req.FollowUpOn);
                if (!p.Success) throw new DomainException(ProblemTypes.ValidationError, "Invalid followUpOn date.", 422);
                lead.FollowUpOn = p.Value;
            }

            lead.Version += 1;
            await db.SaveChangesAsync(ct);
            ApiHelpers.SetETag(httpContext.Response, lead.Version);
            return Results.Ok(new { lead.Id, lead.FirstName, lead.LastName, lead.Phone, lead.Stage, lead.Version });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("UpdateLead");

        endpoints.MapPost("/api/v1/leads/{id}/stage", async (
            string id,
            LeadStageRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branchId = session.BranchId!;
            var lead = await RowLockHelper.LockLeadAsync(db, branchId, id, ct);

            LeadStateMachine.ValidateTransitionOrThrow(lead.Stage, req.Stage);
            if (req.Stage == "lost" && string.IsNullOrWhiteSpace(req.LostReason))
            {
                throw new DomainException(ProblemTypes.ValidationError, "lostReason is required when marking a lead lost.", 422);
            }

            var prev = lead.Stage;
            lead.Stage = req.Stage;
            lead.LostReason = req.Stage == "lost" ? req.LostReason!.Trim() : null;
            if (!string.IsNullOrWhiteSpace(req.TrialAt) && InstantPattern.ExtendedIso.Parse(req.TrialAt) is { Success: true } tAt)
            {
                lead.TrialAt = tAt.Value;
            }
            lead.Version += 1;

            var now = clock.UtcNow;
            db.LeadActivities.Add(new LeadActivity
            {
                Id = $"la_{Guid.NewGuid():N}",
                BranchId = branchId,
                LeadId = lead.Id,
                Type = "stage_changed",
                Note = $"{prev} -> {lead.Stage}",
                OccurredAt = now,
                ActorUserId = session.UserId!,
            });
            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "lead.stage_changed", "lead", lead.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["from"] = prev, ["to"] = lead.Stage });
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return Results.Ok(new { lead.Id, lead.Stage, lead.Version });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("TransitionLeadStage");

        endpoints.MapPost("/api/v1/leads/{id}/activities", async (
            string id,
            LeadActivityRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(req.Type) || string.IsNullOrWhiteSpace(req.Note))
            {
                throw new DomainException(ProblemTypes.ValidationError, "type and note are required.", 422);
            }

            var branchId = session.BranchId!;
            var exists = await db.Leads.AnyAsync(l => l.Id == id && l.BranchId == branchId, ct);
            if (!exists) throw new DomainException("https://forge.invalid/problems/not-found", "Lead not found.", 404);

            var act = new LeadActivity
            {
                Id = $"la_{Guid.NewGuid():N}",
                BranchId = branchId,
                LeadId = id,
                Type = req.Type.Trim(),
                Note = req.Note.Trim(),
                OccurredAt = clock.UtcNow,
                ActorUserId = session.UserId!,
            };
            db.LeadActivities.Add(act);
            await db.SaveChangesAsync(ct);
            return Results.Created($"/api/v1/leads/{id}", new { act.Id, act.Type, act.Note, occurredAt = act.OccurredAt.ToString() });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("AddLeadActivity");

        // AC-011 & AC-091: Atomic, idempotent, row-locked lead conversion with duplicate-phone link confirmation
        endpoints.MapPost("/api/v1/leads/{id}/convert", async (
            string id,
            ConvertLeadRequest req,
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

            var replay = await IdempotencyService.BeginOrReplayAsync(db, branchId, userId, idemKey, "POST", $"/api/v1/leads/{id}/convert", req, now, ct);
            if (replay is not null)
            {
                await tx.CommitAsync(ct);
                return Results.Content(replay.BodyJson, "application/json", statusCode: replay.StatusCode);
            }

            var lead = await RowLockHelper.LockLeadAsync(db, branchId, id, ct);
            if (!string.IsNullOrEmpty(lead.ConvertedMemberId))
            {
                var existingPayload = new { leadId = lead.Id, memberId = lead.ConvertedMemberId, linkedExisting = false };
                await IdempotencyService.CompleteAsync(db, branchId, userId, idemKey, 200, existingPayload, ct);
                await tx.CommitAsync(ct);
                return Results.Ok(existingPayload);
            }

            var matchingExisting = await db.Members.FirstOrDefaultAsync(
                m => m.BranchId == branchId && m.Phone == lead.Phone && m.Status != "anonymized",
                ct);

            string targetMemberId;
            bool linkedExisting;
            if (matchingExisting is not null)
            {
                if (req.ConfirmExistingMemberId != matchingExisting.Id)
                {
                    throw new DomainException(
                        "https://forge.invalid/problems/existing-member-phone-match",
                        $"Phone matches existing member {matchingExisting.MemberCode}. Pass confirmExistingMemberId='{matchingExisting.Id}' to link.",
                        409);
                }
                targetMemberId = matchingExisting.Id;
                linkedExisting = true;
            }
            else
            {
                var code = await RowLockHelper.NextMemberCodeAsync(db, branchId, ct);
                var mem = new Member
                {
                    Id = $"mem_{Guid.NewGuid():N}",
                    BranchId = branchId,
                    MemberCode = code,
                    FirstName = lead.FirstName,
                    LastName = lead.LastName,
                    Phone = lead.Phone,
                    Email = lead.Email,
                    Status = "active",
                    Version = 1,
                    CreatedAt = now,
                };
                db.Members.Add(mem);
                targetMemberId = mem.Id;
                linkedExisting = false;
            }

            lead.ConvertedMemberId = targetMemberId;
            lead.Stage = "won";
            lead.Version += 1;
            db.LeadActivities.Add(new LeadActivity
            {
                Id = $"la_{Guid.NewGuid():N}",
                BranchId = branchId,
                LeadId = lead.Id,
                Type = "converted",
                Note = linkedExisting ? $"Linked to existing member {targetMemberId}" : $"Created new member {targetMemberId}",
                OccurredAt = now,
                ActorUserId = userId,
            });
            AuditService.AddAuditEvent(db, now, userId, session.Role!, "lead.converted", "lead", lead.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["memberId"] = targetMemberId, ["linkedExisting"] = linkedExisting });

            var payload = new { leadId = lead.Id, memberId = targetMemberId, linkedExisting };
            await db.SaveChangesAsync(ct);
            await IdempotencyService.CompleteAsync(db, branchId, userId, idemKey, 200, payload, ct);
            await tx.CommitAsync(ct);

            return Results.Ok(payload);
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("ConvertLead");

        return endpoints;
    }
}
