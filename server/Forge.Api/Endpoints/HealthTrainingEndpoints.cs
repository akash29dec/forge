using Forge.Api.Infrastructure;
using Forge.Application.Abstractions;
using Forge.Application.Problems;
using Forge.Application.Security;
using Forge.Domain.Entities;
using Forge.Domain.Exceptions;
using Forge.Domain.Primitives;
using Forge.Domain.Security;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using NodaTime.Text;

namespace Forge.Api.Endpoints;

public sealed record CreateWorkoutPlanRequest(string Title, string ContentJson);

public sealed record CreateWorkoutVersionRequest(string ContentJson);

public sealed record GrantConsentRequest(string Purpose, string EvidenceNote);

public sealed record CreateAssessmentRequest(string MeasuresJson, string? Notes, string? AssessedOn);

public static class HealthTrainingEndpoints
{
    public const string HealthDisclaimer =
        "Workouts and body measurements are non-medical, non-nutrition fitness tracking notes and do not constitute professional medical advice.";

    public static IEndpointRouteBuilder MapHealthTrainingEndpoints(this IEndpointRouteBuilder endpoints)
    {
        // Workouts (D-24: assigned Trainer RW; Member own published R; unassigned Owner/Manager/Trainer -> 404)
        endpoints.MapGet("/api/v1/members/{id}/workout-plans", async (
            string id,
            ForgeDbContext db,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var current = (CurrentSessionContext)session;
            var branchId = current.BranchId!;
            await EnsureHealthReadAccessAsync(db, branchId, id, current, ct);

            var plans = await db.WorkoutPlans.Where(p => p.BranchId == branchId && p.MemberId == id).OrderByDescending(p => p.CreatedAt).ToListAsync(ct);
            var planIds = plans.Select(p => p.Id).ToList();
            var versions = await db.WorkoutPlanVersions.Where(v => planIds.Contains(v.PlanId)).OrderBy(v => v.VersionNo).ToListAsync(ct);

            var items = plans.Select(p => new
            {
                p.Id,
                p.Title,
                p.TrainerId,
                versions = versions
                    .Where(v => v.PlanId == p.Id && (current.Role != RoleNames.Member || v.PublishedAt.HasValue))
                    .Select(v => new
                    {
                        v.Id,
                        v.VersionNo,
                        v.ContentJson,
                        published = v.PublishedAt.HasValue,
                        publishedAt = v.PublishedAt?.ToString(),
                        createdAt = v.CreatedAt.ToString(),
                    }),
            });

            return Results.Ok(new { items, disclaimer = HealthDisclaimer });
        })
        .RequireAuthorization(AuthorizationPolicyNames.PortalUser)
        .WithName("ListMemberWorkoutPlans");

        endpoints.MapPost("/api/v1/members/{id}/workout-plans", async (
            string id,
            CreateWorkoutPlanRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var current = (CurrentSessionContext)session;
            if (current.Role != RoleNames.Trainer || string.IsNullOrEmpty(current.TrainerId))
            {
                throw new DomainException("https://forge.invalid/problems/not-found", "Member not found.", 404);
            }
            var branchId = current.BranchId!;
            await EnsureAssignedTrainerAsync(db, branchId, id, current.TrainerId, ct);

            if (string.IsNullOrWhiteSpace(req.Title))
            {
                throw new DomainException(ProblemTypes.ValidationError, "Workout plan title is required.", 422);
            }
            ApiHelpers.ValidateMaxLength(req.Title, 200, "title");

            var contentJson = string.IsNullOrWhiteSpace(req.ContentJson) ? "{}" : req.ContentJson;
            ApiHelpers.ValidateJsonObjectOrThrow(contentJson, "contentJson");

            var now = clock.UtcNow;
            var plan = new WorkoutPlan
            {
                Id = $"wp_{Guid.NewGuid():N}",
                BranchId = branchId,
                MemberId = id,
                TrainerId = current.TrainerId,
                Title = req.Title.Trim(),
                CreatedAt = now,
            };
            var ver = new WorkoutPlanVersion
            {
                Id = $"wpv_{Guid.NewGuid():N}",
                PlanId = plan.Id,
                VersionNo = 1,
                ContentJson = contentJson,
                CreatedBy = current.UserId!,
                CreatedAt = now,
                PublishedAt = null,
            };

            db.WorkoutPlans.Add(plan);
            db.WorkoutPlanVersions.Add(ver);
            // AC-129: never write workout content to audit metadata
            AuditService.AddAuditEvent(db, now, current.UserId, current.Role!, "workout_plan.created", "workout_plan", plan.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);

            return Results.Created($"/api/v1/members/{id}/workout-plans", new { plan.Id, plan.Title, draftVersionId = ver.Id, versionNo = ver.VersionNo });
        })
        .RequireAuthorization(AuthorizationPolicyNames.PortalUser)
        .WithName("CreateWorkoutPlan");

        endpoints.MapPost("/api/v1/workout-plans/{id}/versions", async (
            string id,
            CreateWorkoutVersionRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var current = (CurrentSessionContext)session;
            if (current.Role != RoleNames.Trainer || string.IsNullOrEmpty(current.TrainerId))
            {
                throw new DomainException("https://forge.invalid/problems/not-found", "Workout plan not found.", 404);
            }
            var branchId = current.BranchId!;
            var plan = await db.WorkoutPlans.FirstOrDefaultAsync(p => p.Id == id && p.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Workout plan not found.", 404);

            await EnsureAssignedTrainerAsync(db, branchId, plan.MemberId, current.TrainerId, ct);

            // AC-096: published versions are immutable; new edit always creates next versionNo
            var contentJson = string.IsNullOrWhiteSpace(req.ContentJson) ? "{}" : req.ContentJson;
            ApiHelpers.ValidateJsonObjectOrThrow(contentJson, "contentJson");

            var maxVer = await db.WorkoutPlanVersions.Where(v => v.PlanId == plan.Id).MaxAsync(v => (int?)v.VersionNo, ct) ?? 0;
            var now = clock.UtcNow;
            var next = new WorkoutPlanVersion
            {
                Id = $"wpv_{Guid.NewGuid():N}",
                PlanId = plan.Id,
                VersionNo = maxVer + 1,
                ContentJson = contentJson,
                CreatedBy = current.UserId!,
                CreatedAt = now,
                PublishedAt = null,
            };
            db.WorkoutPlanVersions.Add(next);
            AuditService.AddAuditEvent(db, now, current.UserId, current.Role!, "workout_plan.version_created", "workout_plan", plan.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["versionNo"] = next.VersionNo });
            await db.SaveChangesAsync(ct);

            return Results.Created($"/api/v1/members/{plan.MemberId}/workout-plans", new { next.Id, next.VersionNo, published = false });
        })
        .RequireAuthorization(AuthorizationPolicyNames.PortalUser)
        .WithName("CreateWorkoutPlanVersion");

        endpoints.MapPost("/api/v1/workout-plans/{id}/versions/{versionId}/publish", async (
            string id,
            string versionId,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var current = (CurrentSessionContext)session;
            if (current.Role != RoleNames.Trainer || string.IsNullOrEmpty(current.TrainerId))
            {
                throw new DomainException("https://forge.invalid/problems/not-found", "Workout plan not found.", 404);
            }
            var branchId = current.BranchId!;
            var plan = await db.WorkoutPlans.FirstOrDefaultAsync(p => p.Id == id && p.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Workout plan not found.", 404);
            await EnsureAssignedTrainerAsync(db, branchId, plan.MemberId, current.TrainerId, ct);

            var ver = await db.WorkoutPlanVersions.FirstOrDefaultAsync(v => v.Id == versionId && v.PlanId == plan.Id, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Version not found.", 404);

            if (ver.PublishedAt.HasValue)
            {
                throw new DomainException("https://forge.invalid/problems/conflict", "Published workout plan versions are immutable.", 409);
            }

            var now = clock.UtcNow;
            ver.PublishedAt = now;
            AuditService.AddAuditEvent(db, now, current.UserId, current.Role!, "workout_plan.published", "workout_plan", plan.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["versionNo"] = ver.VersionNo });
            await db.SaveChangesAsync(ct);

            return Results.Ok(new { ver.Id, ver.VersionNo, published = true, publishedAt = ver.PublishedAt.ToString() });
        })
        .RequireAuthorization(AuthorizationPolicyNames.PortalUser)
        .WithName("PublishWorkoutPlanVersion");

        // Consents (D-24 & AC-032)
        endpoints.MapGet("/api/v1/members/{id}/consents", async (
            string id,
            ForgeDbContext db,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var current = (CurrentSessionContext)session;
            var branchId = current.BranchId!;
            await EnsureHealthReadAccessAsync(db, branchId, id, current, ct);

            var items = await db.Consents
                .Where(c => c.BranchId == branchId && c.MemberId == id)
                .OrderByDescending(c => c.GrantedAt)
                .Select(c => new
                {
                    c.Id,
                    c.Purpose,
                    c.EvidenceNote,
                    grantedAt = c.GrantedAt.ToString(),
                    withdrawnAt = c.WithdrawnAt.HasValue ? c.WithdrawnAt.Value.ToString() : null,
                })
                .ToListAsync(ct);

            return Results.Ok(new { items });
        })
        .RequireAuthorization(AuthorizationPolicyNames.Authenticated)
        .WithName("ListMemberConsents");

        endpoints.MapPost("/api/v1/members/{id}/consents", async (
            string id,
            GrantConsentRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var current = (CurrentSessionContext)session;
            var branchId = current.BranchId!;
            await EnsureHealthReadAccessAsync(db, branchId, id, current, ct);

            var mem = await db.Members.FirstOrDefaultAsync(m => m.Id == id && m.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Member not found.", 404);
            if (mem.Status == "anonymized") throw new DomainException("https://forge.invalid/problems/conflict", "Anonymized members cannot grant consent.", 409);

            if (string.IsNullOrWhiteSpace(req.EvidenceNote))
            {
                throw new DomainException(ProblemTypes.ValidationError, "evidenceNote is required.", 422);
            }
            ApiHelpers.ValidateMaxLength(req.Purpose, 64, "purpose");
            ApiHelpers.ValidateMaxLength(req.EvidenceNote, 500, "evidenceNote");

            var now = clock.UtcNow;
            var consent = new Consent
            {
                Id = $"cns_{Guid.NewGuid():N}",
                BranchId = branchId,
                MemberId = mem.Id,
                Purpose = string.IsNullOrWhiteSpace(req.Purpose) ? "assessments" : req.Purpose.Trim(),
                GrantedAt = now,
                EvidenceNote = req.EvidenceNote.Trim(),
                RecordedBy = session.UserId!,
                CreatedAt = now,
            };
            db.Consents.Add(consent);
            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "consent.granted", "consent", consent.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["purpose"] = consent.Purpose });
            await db.SaveChangesAsync(ct);

            return Results.Created($"/api/v1/members/{id}/assessments", new { consent.Id, consent.MemberId, consent.Purpose, grantedAt = consent.GrantedAt.ToString() });
        })
        .RequireAuthorization(AuthorizationPolicyNames.Authenticated)
        .WithName("GrantConsent");

        endpoints.MapPost("/api/v1/consents/{id}/withdraw", async (
            string id,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var current = (CurrentSessionContext)session;
            var branchId = current.BranchId!;
            var consent = await db.Consents.FirstOrDefaultAsync(c => c.Id == id && c.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Consent not found.", 404);

            await EnsureHealthReadAccessAsync(db, branchId, consent.MemberId, current, ct);

            var now = clock.UtcNow;
            consent.WithdrawnAt = now;
            AuditService.AddAuditEvent(db, now, current.UserId, current.Role!, "consent.withdrawn", "consent", consent.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);
            return Results.Ok(new { consent.Id, withdrawnAt = consent.WithdrawnAt.ToString() });
        })
        .RequireAuthorization(AuthorizationPolicyNames.Authenticated)
        .WithName("WithdrawConsent");

        // Assessments (AC-031, AC-032, AC-097, AC-098, AC-129)
        endpoints.MapGet("/api/v1/members/{id}/assessments", async (
            string id,
            ForgeDbContext db,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var current = (CurrentSessionContext)session;
            var branchId = current.BranchId!;
            // D-24 strict gate: non-assigned Owner/Manager/Reception/Trainer receives 404
            await EnsureHealthReadAccessAsync(db, branchId, id, current, ct);

            var hasConsent = await db.Consents.AnyAsync(c => c.BranchId == branchId && c.MemberId == id && c.Purpose == "assessments" && c.WithdrawnAt == null, ct);
            var items = await db.Assessments
                .Where(a => a.BranchId == branchId && a.MemberId == id && a.DeletedAt == null)
                .OrderByDescending(a => a.AssessedOn)
                .Select(a => new
                {
                    a.Id,
                    assessedOn = a.AssessedOn.ToString("yyyy-MM-dd", null),
                    a.AssessorUserId,
                    a.MeasuresJson,
                    a.Notes,
                    a.ConsentId,
                })
                .ToListAsync(ct);

            return Results.Ok(new { hasActiveConsent = hasConsent, disclaimer = HealthDisclaimer, items });
        })
        .RequireAuthorization(AuthorizationPolicyNames.Authenticated)
        .WithName("ListMemberAssessments");

        endpoints.MapPost("/api/v1/members/{id}/assessments", async (
            string id,
            CreateAssessmentRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var current = (CurrentSessionContext)session;
            if (current.Role != RoleNames.Trainer || string.IsNullOrEmpty(current.TrainerId))
            {
                throw new DomainException("https://forge.invalid/problems/not-found", "Member not found.", 404);
            }
            var branchId = current.BranchId!;
            await EnsureAssignedTrainerAsync(db, branchId, id, current.TrainerId, ct);

            // AC-032: active non-withdrawn consent required
            var activeConsent = await db.Consents
                .Where(c => c.BranchId == branchId && c.MemberId == id && c.Purpose == "assessments" && c.WithdrawnAt == null)
                .OrderByDescending(c => c.GrantedAt)
                .FirstOrDefaultAsync(ct);
            if (activeConsent is null)
            {
                throw new DomainException("https://forge.invalid/problems/consent-required", "Active assessment consent is required before recording assessments.", 409);
            }

            var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
            var now = clock.UtcNow;
            var assessedOn = GymDay.FromUtcInstant(now, branch.TimeZone);
            if (!string.IsNullOrWhiteSpace(req.AssessedOn))
            {
                var parsedDate = LocalDatePattern.Iso.Parse(req.AssessedOn.Trim());
                if (!parsedDate.Success)
                {
                    throw new DomainException(ProblemTypes.ValidationError, "assessedOn must be YYYY-MM-DD.", 422);
                }
                assessedOn = parsedDate.Value;
            }

            var measuresJson = string.IsNullOrWhiteSpace(req.MeasuresJson) ? "{}" : req.MeasuresJson;
            ApiHelpers.ValidateJsonObjectOrThrow(measuresJson, "measuresJson");
            ApiHelpers.ValidateMaxLength(req.Notes, 2000, "notes");

            var asm = new Assessment
            {
                Id = $"asm_{Guid.NewGuid():N}",
                BranchId = branchId,
                MemberId = id,
                AssessedOn = assessedOn,
                AssessorUserId = current.UserId!,
                MeasuresJson = measuresJson,
                Notes = string.IsNullOrWhiteSpace(req.Notes) ? null : req.Notes.Trim(),
                ConsentId = activeConsent.Id,
                CreatedAt = now,
            };
            db.Assessments.Add(asm);
            // AC-129: audit metadata excludes health measures and clinical/body notes
            AuditService.AddAuditEvent(db, now, current.UserId, current.Role!, "assessment.created", "assessment", asm.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["memberId"] = id });
            await db.SaveChangesAsync(ct);

            return Results.Created($"/api/v1/members/{id}/assessments", new
            {
                asm.Id,
                assessedOn = asm.AssessedOn.ToString("yyyy-MM-dd", null),
                disclaimer = HealthDisclaimer,
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.Authenticated)
        .WithName("CreateMemberAssessment");

        return endpoints;
    }

    private static async Task EnsureHealthReadAccessAsync(
        ForgeDbContext db,
        string branchId,
        string memberId,
        CurrentSessionContext current,
        CancellationToken ct)
    {
        if (current.Role == RoleNames.Member && current.MemberId == memberId)
        {
            var exists = await db.Members.AnyAsync(m => m.Id == memberId && m.BranchId == branchId, ct);
            if (!exists) throw new DomainException("https://forge.invalid/problems/not-found", "Member not found.", 404);
            return;
        }

        if (current.Role == RoleNames.Trainer && !string.IsNullOrEmpty(current.TrainerId))
        {
            await EnsureAssignedTrainerAsync(db, branchId, memberId, current.TrainerId, ct);
            return;
        }

        // Owner/Manager/Reception or unassigned user receives 404 for health endpoints (AC-031, D-24)
        throw new DomainException("https://forge.invalid/problems/not-found", "Member not found.", 404);
    }

    private static async Task EnsureAssignedTrainerAsync(
        ForgeDbContext db,
        string branchId,
        string memberId,
        string trainerId,
        CancellationToken ct)
    {
        var assigned = await db.TrainerAssignments.AnyAsync(
            ta => ta.BranchId == branchId && ta.MemberId == memberId && ta.TrainerId == trainerId && ta.AssignedTo == null,
            ct);
        if (!assigned)
        {
            throw new DomainException("https://forge.invalid/problems/not-found", "Member not found.", 404);
        }
    }
}
