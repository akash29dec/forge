using Forge.Api.Infrastructure;
using Forge.Application.Abstractions;
using Forge.Application.Problems;
using Forge.Application.Security;
using Forge.Domain.Entities;
using Forge.Domain.Exceptions;
using Forge.Domain.Security;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Phone;
using Forge.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using NodaTime.Text;

namespace Forge.Api.Endpoints;

public sealed record CreateTrainerRequest(string Name, string Specialty, string? Phone, string? Email);

public sealed record PatchTrainerRequest(string? Name, string? Specialty, string? Phone, string? Email, string? Status);

public sealed record CreateAvailabilityRequest(string StartsAt, string EndsAt);

public sealed record CreatePlanRequest(
    string Name,
    string Description,
    int DurationDays,
    long PriceMinor,
    string Currency,
    bool FreezeAllowed,
    int MaxFreezeDays,
    string? EffectiveFrom);

public sealed record PatchPlanRequest(string? Name, string? Description);

public sealed record CreatePlanVersionRequest(
    int DurationDays,
    long PriceMinor,
    string Currency,
    bool FreezeAllowed,
    int MaxFreezeDays,
    string EffectiveFrom);

public static class TrainersAndPlansEndpoints
{
    public static IEndpointRouteBuilder MapTrainersAndPlansEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/v1/trainers", async (
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateAllowedQueryParams(httpContext.Request, "cursor", "limit");
            var limit = ApiHelpers.ParseLimit(httpContext.Request);
            var items = await db.Trainers
                .Where(t => t.BranchId == session.BranchId)
                .OrderBy(t => t.Name)
                .Take(limit)
                .Select(t => new { t.Id, t.Name, t.Specialty, t.Phone, t.Email, t.Status, t.Version })
                .ToListAsync(ct);

            return Results.Ok(new { items, nextCursor = (string?)null });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("ListTrainers");

        endpoints.MapGet("/api/v1/trainers/{id}", async (
            string id,
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var current = (CurrentSessionContext)session;
            if (current.Role == RoleNames.Trainer && current.TrainerId != id)
            {
                throw new DomainException("https://forge.invalid/problems/not-found", "Trainer not found.", 404);
            }

            var trainer = await db.Trainers.FirstOrDefaultAsync(t => t.Id == id && t.BranchId == current.BranchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Trainer not found.", 404);

            var avail = await db.TrainerAvailabilities
                .Where(a => a.TrainerId == trainer.Id && a.BranchId == current.BranchId)
                .OrderBy(a => a.StartsAt)
                .Select(a => new { a.Id, startsAt = a.StartsAt.ToString(), endsAt = a.EndsAt.ToString() })
                .ToListAsync(ct);

            ApiHelpers.SetETag(httpContext.Response, trainer.Version);
            return Results.Ok(new { trainer.Id, trainer.Name, trainer.Specialty, trainer.Phone, trainer.Email, trainer.Status, trainer.Version, availability = avail });
        })
        .RequireAuthorization(AuthorizationPolicyNames.StaffAll)
        .WithName("GetTrainer");

        endpoints.MapPost("/api/v1/trainers", async (
            CreateTrainerRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(req.Name) || string.IsNullOrWhiteSpace(req.Specialty))
            {
                throw new DomainException(ProblemTypes.ValidationError, "name and specialty are required.", 422);
            }

            var branch = await db.Branches.FirstAsync(b => b.Id == session.BranchId, ct);
            var phone = PhoneNormalizer.NormalizeNullable(req.Phone, branch.DefaultCountryCode);

            var now = clock.UtcNow;
            var trainer = new Trainer
            {
                Id = $"tr_{Guid.NewGuid():N}",
                BranchId = branch.Id,
                Name = req.Name.Trim(),
                Specialty = req.Specialty.Trim(),
                Phone = phone,
                Email = req.Email?.Trim(),
                Status = "active",
                Version = 1,
                CreatedAt = now,
            };
            db.Trainers.Add(trainer);
            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "trainer.created", "trainer", trainer.Id, branch.Id, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);

            ApiHelpers.SetETag(httpContext.Response, trainer.Version);
            return Results.Created($"/api/v1/trainers/{trainer.Id}", new { trainer.Id, trainer.Name, trainer.Specialty, trainer.Phone, trainer.Email, trainer.Status, trainer.Version });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("CreateTrainer");

        endpoints.MapPatch("/api/v1/trainers/{id}", async (
            string id,
            PatchTrainerRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var trainer = await db.Trainers.FirstOrDefaultAsync(t => t.Id == id && t.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Trainer not found.", 404);

            ApiHelpers.RequireIfMatch(httpContext.Request, trainer.Version);

            if (!string.IsNullOrWhiteSpace(req.Name)) trainer.Name = req.Name.Trim();
            if (!string.IsNullOrWhiteSpace(req.Specialty)) trainer.Specialty = req.Specialty.Trim();
            if (req.Email is not null) trainer.Email = string.IsNullOrWhiteSpace(req.Email) ? null : req.Email.Trim();
            if (req.Phone is not null)
            {
                var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
                trainer.Phone = PhoneNormalizer.NormalizeNullable(req.Phone, branch.DefaultCountryCode);
            }
            if (!string.IsNullOrWhiteSpace(req.Status))
            {
                if (req.Status is not ("active" or "inactive")) throw new DomainException(ProblemTypes.ValidationError, "Invalid trainer status.", 422);
                trainer.Status = req.Status;
            }

            trainer.Version += 1;
            AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "trainer.updated", "trainer", trainer.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);

            ApiHelpers.SetETag(httpContext.Response, trainer.Version);
            return Results.Ok(new { trainer.Id, trainer.Name, trainer.Specialty, trainer.Phone, trainer.Email, trainer.Status, trainer.Version });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("UpdateTrainer");

        endpoints.MapGet("/api/v1/trainers/{id}/availability", async (
            string id,
            ForgeDbContext db,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            if (!await db.Trainers.AnyAsync(t => t.Id == id && t.BranchId == branchId, ct))
            {
                throw new DomainException("https://forge.invalid/problems/not-found", "Trainer not found.", 404);
            }

            var items = await db.TrainerAvailabilities
                .Where(a => a.TrainerId == id && a.BranchId == branchId)
                .OrderBy(a => a.StartsAt)
                .Select(a => new { a.Id, startsAt = a.StartsAt.ToString(), endsAt = a.EndsAt.ToString() })
                .ToListAsync(ct);

            return Results.Ok(new { items });
        })
        .RequireAuthorization(AuthorizationPolicyNames.StaffAll)
        .WithName("ListTrainerAvailability");

        endpoints.MapPost("/api/v1/trainers/{id}/availability", async (
            string id,
            CreateAvailabilityRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            if (!await db.Trainers.AnyAsync(t => t.Id == id && t.BranchId == branchId, ct))
            {
                throw new DomainException("https://forge.invalid/problems/not-found", "Trainer not found.", 404);
            }

            var starts = InstantPattern.ExtendedIso.Parse(req.StartsAt);
            var ends = InstantPattern.ExtendedIso.Parse(req.EndsAt);
            if (!starts.Success || !ends.Success || ends.Value <= starts.Value)
            {
                throw new DomainException(ProblemTypes.ValidationError, "Valid ISO UTC startsAt and endsAt (endsAt > startsAt) required.", 422);
            }

            var av = new TrainerAvailability
            {
                Id = $"av_{Guid.NewGuid():N}",
                BranchId = branchId,
                TrainerId = id,
                StartsAt = starts.Value,
                EndsAt = ends.Value,
                CreatedAt = clock.UtcNow,
            };
            db.TrainerAvailabilities.Add(av);
            await db.SaveChangesAsync(ct);

            return Results.Created($"/api/v1/trainers/{id}/availability", new { av.Id, startsAt = av.StartsAt.ToString(), endsAt = av.EndsAt.ToString() });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("CreateTrainerAvailability");

        endpoints.MapDelete("/api/v1/trainers/{id}/availability/{availabilityId}", async (
            string id,
            string availabilityId,
            ForgeDbContext db,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var av = await db.TrainerAvailabilities.FirstOrDefaultAsync(
                a => a.Id == availabilityId && a.TrainerId == id && a.BranchId == session.BranchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Availability window not found.", 404);

            db.TrainerAvailabilities.Remove(av);
            await db.SaveChangesAsync(ct);
            return Results.NoContent();
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("DeleteTrainerAvailability");

        // Plans & Plan Versions
        endpoints.MapGet("/api/v1/plans", async (
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateAllowedQueryParams(httpContext.Request, "cursor", "limit");
            var branchId = session.BranchId!;
            var plans = await db.Plans.Where(p => p.BranchId == branchId).OrderBy(p => p.Name).ToListAsync(ct);
            var planIds = plans.Select(p => p.Id).ToList();
            var versions = await db.PlanVersions.Where(v => planIds.Contains(v.PlanId)).OrderBy(v => v.VersionNo).ToListAsync(ct);

            var items = plans.Select(p => new
            {
                p.Id,
                p.Name,
                p.Description,
                p.Active,
                p.Version,
                versions = versions.Where(v => v.PlanId == p.Id).Select(v => new
                {
                    v.Id,
                    v.VersionNo,
                    v.DurationDays,
                    v.PriceMinor,
                    v.Currency,
                    v.FreezeAllowed,
                    v.MaxFreezeDays,
                    effectiveFrom = v.EffectiveFrom.ToString("yyyy-MM-dd", null),
                })
            });

            return Results.Ok(new { items, nextCursor = (string?)null });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("ListPlans");

        endpoints.MapGet("/api/v1/plans/{id}", async (
            string id,
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var plan = await db.Plans.FirstOrDefaultAsync(p => p.Id == id && p.BranchId == session.BranchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Plan not found.", 404);

            var versions = await db.PlanVersions.Where(v => v.PlanId == plan.Id).OrderBy(v => v.VersionNo).ToListAsync(ct);
            ApiHelpers.SetETag(httpContext.Response, plan.Version);
            return Results.Ok(new
            {
                plan.Id,
                plan.Name,
                plan.Description,
                plan.Active,
                plan.Version,
                versions = versions.Select(v => new { v.Id, v.VersionNo, v.DurationDays, v.PriceMinor, v.Currency, v.FreezeAllowed, v.MaxFreezeDays, effectiveFrom = v.EffectiveFrom.ToString("yyyy-MM-dd", null) }),
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("GetPlan");

        endpoints.MapPost("/api/v1/plans", async (
            CreatePlanRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(req.Name) || req.DurationDays <= 0 || req.PriceMinor < 0 || req.MaxFreezeDays < 0)
            {
                throw new DomainException(ProblemTypes.ValidationError, "Valid plan name, positive durationDays, and non-negative priceMinor/maxFreezeDays required.", 422);
            }

            var branch = await db.Branches.FirstAsync(b => b.Id == session.BranchId, ct);
            var effective = string.IsNullOrWhiteSpace(req.EffectiveFrom)
                ? Domain.Primitives.GymDay.FromUtcInstant(clock.UtcNow, branch.TimeZone)
                : LocalDatePattern.Iso.Parse(req.EffectiveFrom).Value;

            var now = clock.UtcNow;
            var plan = new Plan
            {
                Id = $"pl_{Guid.NewGuid():N}",
                BranchId = branch.Id,
                Name = req.Name.Trim(),
                Description = req.Description?.Trim() ?? string.Empty,
                Active = true,
                Version = 1,
                CreatedAt = now,
            };
            var pv = new PlanVersion
            {
                Id = $"pv_{Guid.NewGuid():N}",
                PlanId = plan.Id,
                VersionNo = 1,
                DurationDays = req.DurationDays,
                PriceMinor = req.PriceMinor,
                Currency = string.IsNullOrWhiteSpace(req.Currency) ? branch.Currency : req.Currency.Trim().ToUpperInvariant(),
                FreezeAllowed = req.FreezeAllowed,
                MaxFreezeDays = req.MaxFreezeDays,
                EffectiveFrom = effective,
                CreatedAt = now,
            };

            db.Plans.Add(plan);
            db.PlanVersions.Add(pv);
            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "plan.created", "plan", plan.Id, branch.Id, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);

            ApiHelpers.SetETag(httpContext.Response, plan.Version);
            return Results.Created($"/api/v1/plans/{plan.Id}", new { plan.Id, plan.Name, plan.Active, plan.Version, currentVersion = new { pv.Id, pv.VersionNo, pv.DurationDays, pv.PriceMinor, pv.Currency } });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("CreatePlan");

        endpoints.MapPatch("/api/v1/plans/{id}", async (
            string id,
            PatchPlanRequest req,
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var plan = await db.Plans.FirstOrDefaultAsync(p => p.Id == id && p.BranchId == session.BranchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Plan not found.", 404);

            ApiHelpers.RequireIfMatch(httpContext.Request, plan.Version);
            if (!string.IsNullOrWhiteSpace(req.Name)) plan.Name = req.Name.Trim();
            if (req.Description is not null) plan.Description = req.Description.Trim();
            plan.Version += 1;
            await db.SaveChangesAsync(ct);

            ApiHelpers.SetETag(httpContext.Response, plan.Version);
            return Results.Ok(new { plan.Id, plan.Name, plan.Description, plan.Active, plan.Version });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("UpdatePlan");

        endpoints.MapPost("/api/v1/plans/{id}/versions", async (
            string id,
            CreatePlanVersionRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var plan = await db.Plans.FirstOrDefaultAsync(p => p.Id == id && p.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Plan not found.", 404);

            if (req.DurationDays <= 0 || req.PriceMinor < 0 || req.MaxFreezeDays < 0 || string.IsNullOrWhiteSpace(req.Currency) || req.Currency.Trim().Length != 3)
            {
                throw new DomainException(ProblemTypes.ValidationError, "Invalid plan version parameters.", 422);
            }

            var parsedDate = LocalDatePattern.Iso.Parse(req.EffectiveFrom);
            if (!parsedDate.Success)
            {
                throw new DomainException(ProblemTypes.ValidationError, "Invalid effectiveFrom date (YYYY-MM-DD).", 422);
            }

            var maxVer = await db.PlanVersions.Where(v => v.PlanId == plan.Id).MaxAsync(v => (int?)v.VersionNo, ct) ?? 0;
            var pv = new PlanVersion
            {
                Id = $"pv_{Guid.NewGuid():N}",
                PlanId = plan.Id,
                VersionNo = maxVer + 1,
                DurationDays = req.DurationDays,
                PriceMinor = req.PriceMinor,
                Currency = req.Currency.Trim().ToUpperInvariant(),
                FreezeAllowed = req.FreezeAllowed,
                MaxFreezeDays = req.MaxFreezeDays,
                EffectiveFrom = parsedDate.Value,
                CreatedAt = clock.UtcNow,
            };
            db.PlanVersions.Add(pv);
            AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "plan.version_created", "plan", plan.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["versionNo"] = pv.VersionNo });
            await db.SaveChangesAsync(ct);

            return Results.Created($"/api/v1/plans/{plan.Id}", new { pv.Id, pv.PlanId, pv.VersionNo, pv.DurationDays, pv.PriceMinor, pv.Currency, pv.FreezeAllowed, pv.MaxFreezeDays, effectiveFrom = pv.EffectiveFrom.ToString("yyyy-MM-dd", null) });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("CreatePlanVersion");

        endpoints.MapPost("/api/v1/plans/{id}/archive", async (
            string id,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var plan = await db.Plans.FirstOrDefaultAsync(p => p.Id == id && p.BranchId == session.BranchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Plan not found.", 404);

            plan.Active = false;
            plan.Version += 1;
            AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "plan.archived", "plan", plan.Id, session.BranchId!, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);
            return Results.Ok(new { plan.Id, plan.Active });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("ArchivePlan");

        return endpoints;
    }
}
