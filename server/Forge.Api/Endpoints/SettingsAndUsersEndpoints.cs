using System.Security.Cryptography;
using System.Text;
using Forge.Api.Infrastructure;
using Forge.Application.Abstractions;
using Forge.Application.Problems;
using Forge.Application.Security;
using Forge.Domain.Entities;
using Forge.Domain.Exceptions;
using Forge.Domain.Primitives;
using Forge.Domain.Security;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Security;
using Forge.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using NodaTime;

namespace Forge.Api.Endpoints;

public sealed record UpdateSettingsRequest(
    string? Name,
    string? TimeZone,
    string? Currency,
    string? DefaultCountryCode,
    short? FinancialYearStartMonth,
    string? PoliciesJson,
    string? PreferencesJson = null);

public sealed record UpdatePreferencesRequest(string PreferencesJson);

public sealed record CreateBranchRequest(
    string Name,
    string? TimeZone = null,
    string? Currency = null,
    string? DefaultCountryCode = null,
    short? FinancialYearStartMonth = null);

public sealed record CreateUserRequest(
    string Email,
    string DisplayName,
    string Role,
    string? MemberId,
    string? TrainerId,
    IReadOnlyList<string>? BranchIds = null);

public sealed record PatchUserRequest(
    string? DisplayName,
    string? Role);

public sealed record UpdateUserBranchesRequest(
    IReadOnlyList<string> BranchIds);

public static class SettingsAndUsersEndpoints
{
    public static IEndpointRouteBuilder MapSettingsAndUsersEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/v1/overview", async (
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateAllowedQueryParams(httpContext.Request);
            var branchId = session.BranchId!;
            var branch = await db.Branches.AsNoTracking().FirstAsync(b => b.Id == branchId, ct);
            var today = GymDay.FromUtcInstant(clock.UtcNow, branch.TimeZone);
            var zone = DateTimeZoneProviders.Tzdb[branch.TimeZone];
            var dayStart = zone.AtStartOfDay(today).ToInstant();
            var dayEnd = zone.AtStartOfDay(today.PlusDays(1)).ToInstant();

            var conn = db.Database.GetDbConnection();
            if (conn.State != System.Data.ConnectionState.Open)
                await conn.OpenAsync(ct);

            int checkInsToday = 0, activeMembers = 0, classesToday = 0, overdueMaintenanceCount = 0, followUpsDueTodayCount = 0;
            long outstandingMinor = 0;
            await using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = """
                    SELECT
                        (SELECT COUNT(*)::int FROM attendance WHERE branch_id = @b AND gym_day = @today),
                        (SELECT COUNT(DISTINCT member_id)::int FROM memberships WHERE branch_id = @b AND status = 'active' AND start_date <= @today AND end_date >= @today),
                        (SELECT COUNT(*)::int FROM classes WHERE branch_id = @b AND status = 'scheduled' AND starts_at >= @dayStart AND starts_at < @dayEnd),
                        (SELECT COALESCE(SUM(total_minor), 0)::bigint FROM invoices WHERE branch_id = @b AND status <> 'void')
                          - (SELECT COALESCE(SUM(a.amount_minor), 0)::bigint FROM payment_allocations a JOIN invoices i ON a.invoice_id = i.id WHERE a.branch_id = @b AND i.status <> 'void'),
                        (SELECT COUNT(*)::int FROM maintenance_tasks WHERE branch_id = @b AND status <> 'done' AND due_on < @today),
                        (SELECT COUNT(*)::int FROM leads WHERE branch_id = @b AND follow_up_on IS NOT NULL AND follow_up_on <= @today AND stage NOT IN ('won', 'lost'));
                    """;
                var pB = cmd.CreateParameter(); pB.ParameterName = "b"; pB.Value = branchId; cmd.Parameters.Add(pB);
                var pToday = cmd.CreateParameter(); pToday.ParameterName = "today"; pToday.Value = today; cmd.Parameters.Add(pToday);
                var pStart = cmd.CreateParameter(); pStart.ParameterName = "dayStart"; pStart.Value = dayStart; cmd.Parameters.Add(pStart);
                var pEnd = cmd.CreateParameter(); pEnd.ParameterName = "dayEnd"; pEnd.Value = dayEnd; cmd.Parameters.Add(pEnd);

                await using var reader = await cmd.ExecuteReaderAsync(ct);
                if (await reader.ReadAsync(ct))
                {
                    checkInsToday = reader.GetInt32(0);
                    activeMembers = reader.GetInt32(1);
                    classesToday = reader.GetInt32(2);
                    outstandingMinor = reader.GetInt64(3);
                    overdueMaintenanceCount = reader.GetInt32(4);
                    followUpsDueTodayCount = reader.GetInt32(5);
                }
            }

            var totalBranches = session.Role == RoleNames.Owner
                ? await db.Branches.CountAsync(ct)
                : await db.UserBranches.CountAsync(ub => ub.UserId == session.UserId, ct);

            return Results.Ok(new
            {
                branchId = branch.Id,
                branchName = branch.Name,
                gymDay = today.ToString("yyyy-MM-dd", null),
                currency = branch.Currency,
                checkInsToday,
                activeMembers,
                classesToday,
                outstandingMinor,
                overdueMaintenanceCount,
                followUpsDueTodayCount,
                totalBranches,
                limitations = "As recorded in Forge; not bank-reconciled.",
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("GetOverview");

        endpoints.MapGet("/api/v1/branches", async (
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateAllowedQueryParams(httpContext.Request);
            var isOwner = session.Role == RoleNames.Owner;
            var branchQuery = isOwner
                ? db.Branches.AsNoTracking()
                : from b in db.Branches.AsNoTracking()
                  join ub in db.UserBranches.AsNoTracking() on b.Id equals ub.BranchId
                  where ub.UserId == session.UserId
                  select b;

            var branches = await branchQuery
                .OrderByDescending(b => b.IsDefault)
                .ThenBy(b => b.CreatedAt)
                .ToListAsync(ct);

            var branchIds = branches.Select(b => b.Id).ToList();
            var memberCounts = await db.Members.AsNoTracking()
                .Where(m => branchIds.Contains(m.BranchId) && m.Status == "active")
                .GroupBy(m => m.BranchId)
                .Select(g => new { BranchId = g.Key, Count = g.Count() })
                .ToDictionaryAsync(x => x.BranchId, x => x.Count, ct);

            var staffCounts = await db.UserBranches.AsNoTracking()
                .Where(ub => branchIds.Contains(ub.BranchId))
                .GroupBy(ub => ub.BranchId)
                .Select(g => new { BranchId = g.Key, Count = g.Count() })
                .ToDictionaryAsync(x => x.BranchId, x => x.Count, ct);

            var items = branches.Select(b => new
            {
                b.Id,
                b.Name,
                b.TimeZone,
                b.Currency,
                b.DefaultCountryCode,
                b.FinancialYearStartMonth,
                b.IsDefault,
                activeMembers = memberCounts.GetValueOrDefault(b.Id, 0),
                staffCount = staffCounts.GetValueOrDefault(b.Id, 0),
                isCurrent = b.Id == session.BranchId,
            }).ToList();

            return Results.Ok(new { currentBranchId = session.BranchId, items });
        })
        .RequireAuthorization(AuthorizationPolicyNames.Authenticated)
        .WithName("ListBranches");

        endpoints.MapPost("/api/v1/branches", async (
            CreateBranchRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(req.Name) || req.Name.Trim().Length > 200)
            {
                throw new DomainException(ProblemTypes.ValidationError, "Branch name is required (max 200 characters).", 422);
            }

            var trimmedName = req.Name.Trim();
            var nameLower = trimmedName.ToLowerInvariant();
            if (await db.Branches.AnyAsync(b => b.Name.ToLower() == nameLower, ct))
            {
                throw new DomainException("https://forge.invalid/problems/conflict", "A branch with this name already exists.", 409);
            }

            var templateBranch = await db.Branches.AsNoTracking().FirstAsync(b => b.Id == session.BranchId, ct);
            var timeZone = string.IsNullOrWhiteSpace(req.TimeZone) ? templateBranch.TimeZone : req.TimeZone.Trim();
            if (DateTimeZoneProviders.Tzdb.GetZoneOrNull(timeZone) is null)
            {
                throw new DomainException(ProblemTypes.ValidationError, "Unknown IANA time zone.", 422);
            }

            var currency = string.IsNullOrWhiteSpace(req.Currency) ? templateBranch.Currency : req.Currency.Trim().ToUpperInvariant();
            if (currency.Length != 3)
            {
                throw new DomainException(ProblemTypes.ValidationError, "Currency must be a 3-letter ISO code.", 422);
            }

            var countryCode = string.IsNullOrWhiteSpace(req.DefaultCountryCode)
                ? templateBranch.DefaultCountryCode
                : req.DefaultCountryCode.Trim();
            ApiHelpers.ValidateMaxLength(countryCode, 20, "defaultCountryCode");
            var fyStart = req.FinancialYearStartMonth ?? templateBranch.FinancialYearStartMonth;
            if (fyStart is < 1 or > 12)
            {
                throw new DomainException(ProblemTypes.ValidationError, "Financial year start month must be 1..12.", 422);
            }

            var now = clock.UtcNow;
            var branch = new Branch
            {
                Id = $"br_{Guid.NewGuid():N}",
                Name = trimmedName,
                TimeZone = timeZone,
                Currency = currency,
                DefaultCountryCode = countryCode,
                FinancialYearStartMonth = fyStart,
                IsDefault = false,
                Version = 1,
                CreatedAt = now,
            };

            var templatePolicy = await db.Settings.AsNoTracking()
                .FirstOrDefaultAsync(s => s.BranchId == templateBranch.Id && s.Key == "policies", ct);
            var templatePrefs = await db.Settings.AsNoTracking()
                .FirstOrDefaultAsync(s => s.BranchId == templateBranch.Id && s.Key == "workspace_preferences", ct);

            db.Branches.Add(branch);
            db.Settings.Add(new Setting
            {
                BranchId = branch.Id,
                Key = "policies",
                ValueJson = templatePolicy?.ValueJson ?? """{"maxFreezeDays":30,"graceDays":0,"duplicateCheckInMinutes":60,"renewalWindowDays":14,"bookingWindowDays":14}""",
                Version = 1,
                UpdatedBy = session.UserId!,
                UpdatedAt = now,
            });
            if (templatePrefs is not null)
            {
                db.Settings.Add(new Setting
                {
                    BranchId = branch.Id,
                    Key = "workspace_preferences",
                    ValueJson = templatePrefs.ValueJson,
                    Version = 1,
                    UpdatedBy = session.UserId!,
                    UpdatedAt = now,
                });
            }

            var ownerIds = await db.Users.AsNoTracking()
                .Where(u => u.Role == RoleNames.Owner && u.Status == "active")
                .Select(u => u.Id)
                .ToListAsync(ct);

            foreach (var ownerId in ownerIds.Distinct())
            {
                db.UserBranches.Add(new UserBranch { UserId = ownerId, BranchId = branch.Id });
            }

            AuditService.AddAuditEvent(
                db,
                now,
                session.UserId,
                session.Role!,
                "branch.created",
                "branch",
                branch.Id,
                branch.Id,
                httpContext.TraceIdentifier,
                httpContext.Connection.RemoteIpAddress?.ToString(),
                new Dictionary<string, object?> { ["name"] = branch.Name, ["currency"] = branch.Currency, ["timeZone"] = branch.TimeZone });

            await db.SaveChangesAsync(ct);

            return Results.Created($"/api/v1/branches/{branch.Id}", new
            {
                branch = new
                {
                    branch.Id,
                    branch.Name,
                    branch.TimeZone,
                    branch.Currency,
                    branch.DefaultCountryCode,
                    branch.FinancialYearStartMonth,
                    branch.IsDefault,
                    activeMembers = 0,
                    staffCount = ownerIds.Distinct().Count(),
                    isCurrent = false,
                },
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("CreateBranch");

        endpoints.MapGet("/api/v1/settings", async (
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateAllowedQueryParams(httpContext.Request);
            var branch = await db.Branches.FirstAsync(b => b.Id == session.BranchId, ct);
            var policies = await db.Settings.FirstOrDefaultAsync(s => s.BranchId == branch.Id && s.Key == "policies", ct);
            var preferences = await db.Settings.FirstOrDefaultAsync(s => s.BranchId == branch.Id && s.Key == "workspace_preferences", ct);
            ApiHelpers.SetETag(httpContext.Response, branch.Version);

            return Results.Ok(new
            {
                branch = new
                {
                    branch.Id,
                    branch.Name,
                    branch.TimeZone,
                    branch.Currency,
                    branch.DefaultCountryCode,
                    branch.FinancialYearStartMonth,
                    branch.Version,
                },
                policiesJson = policies?.ValueJson ?? "{}",
                preferencesJson = preferences?.ValueJson ?? "{}",
                integrations = new[]
                {
                    new { name = "Payment provider", status = "Not connected", missing = "Provider credentials and webhook secret (M5)" },
                    new { name = "SMS / WhatsApp / email", status = "Not connected", missing = "Channel provider credentials and consent templates (M5)" },
                    new { name = "Biometric / door devices", status = "Not connected", missing = "Device gateway configuration (M5)" },
                    new { name = "Accounting export", status = "Not connected", missing = "Accountant format profile (M5)" },
                }
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("GetSettings");

        endpoints.MapPatch("/api/v1/settings", async (
            UpdateSettingsRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branch = await db.Branches.FirstAsync(b => b.Id == session.BranchId, ct);
            ApiHelpers.RequireIfMatch(httpContext.Request, branch.Version);

            var changedFields = new List<string>();
            if (!string.IsNullOrWhiteSpace(req.Name))
            {
                var trimmedName = req.Name.Trim();
                ApiHelpers.ValidateMaxLength(trimmedName, 200, "name");
                var nameLower = trimmedName.ToLowerInvariant();
                if (await db.Branches.AnyAsync(b => b.Id != branch.Id && b.Name.ToLower() == nameLower, ct))
                {
                    throw new DomainException("https://forge.invalid/problems/conflict", "A branch with this name already exists.", 409);
                }
                branch.Name = trimmedName;
                changedFields.Add("name");
            }
            if (!string.IsNullOrWhiteSpace(req.TimeZone))
            {
                var tz = req.TimeZone.Trim();
                if (DateTimeZoneProviders.Tzdb.GetZoneOrNull(tz) is null)
                {
                    throw new DomainException(ProblemTypes.ValidationError, "Unknown IANA time zone.", 422);
                }
                branch.TimeZone = tz;
                changedFields.Add("timeZone");
            }
            if (!string.IsNullOrWhiteSpace(req.Currency))
            {
                if (req.Currency.Trim().Length != 3) throw new DomainException(ProblemTypes.ValidationError, "Invalid currency code.", 422);
                branch.Currency = req.Currency.Trim().ToUpperInvariant();
                changedFields.Add("currency");
            }
            if (!string.IsNullOrWhiteSpace(req.DefaultCountryCode))
            {
                var cc = req.DefaultCountryCode.Trim();
                ApiHelpers.ValidateMaxLength(cc, 20, "defaultCountryCode");
                branch.DefaultCountryCode = cc;
                changedFields.Add("defaultCountryCode");
            }
            if (req.FinancialYearStartMonth.HasValue)
            {
                if (req.FinancialYearStartMonth.Value is < 1 or > 12) throw new DomainException(ProblemTypes.ValidationError, "Invalid FY start month.", 422);
                branch.FinancialYearStartMonth = req.FinancialYearStartMonth.Value;
                changedFields.Add("financialYearStartMonth");
            }

            branch.Version += 1;

            if (!string.IsNullOrWhiteSpace(req.PoliciesJson))
            {
                ApiHelpers.ValidateJsonObjectOrThrow(req.PoliciesJson, "policiesJson");
                await RowLockHelper.AcquireAdvisoryLockAsync(db, $"setting:{branch.Id}:policies", ct);
                await UpsertBranchSettingAsync(db, branch.Id, "policies", req.PoliciesJson, session.UserId!, clock.UtcNow, ct);
                changedFields.Add("policies");
            }

            if (!string.IsNullOrWhiteSpace(req.PreferencesJson))
            {
                ApiHelpers.ValidateJsonObjectOrThrow(req.PreferencesJson, "preferencesJson");
                await RowLockHelper.AcquireAdvisoryLockAsync(db, $"setting:{branch.Id}:workspace_preferences", ct);
                await UpsertBranchSettingAsync(db, branch.Id, "workspace_preferences", req.PreferencesJson, session.UserId!, clock.UtcNow, ct);
                changedFields.Add("workspace_preferences");
            }

            AuditService.AddAuditEvent(
                db,
                clock.UtcNow,
                session.UserId,
                session.Role!,
                "settings.updated",
                "branch",
                branch.Id,
                branch.Id,
                httpContext.TraceIdentifier,
                httpContext.Connection.RemoteIpAddress?.ToString(),
                new Dictionary<string, object?> { ["fields"] = string.Join(",", changedFields) });

            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            ApiHelpers.SetETag(httpContext.Response, branch.Version);
            return Results.Ok(new { branch.Id, branch.Name, branch.TimeZone, branch.Currency, branch.DefaultCountryCode, branch.FinancialYearStartMonth, branch.Version });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("UpdateSettings");

        endpoints.MapGet("/api/v1/preferences", async (
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateAllowedQueryParams(httpContext.Request);
            var branchId = session.BranchId!;
            var pref = await db.Settings.AsNoTracking()
                .FirstOrDefaultAsync(s => s.BranchId == branchId && s.Key == "workspace_preferences", ct);
            return Results.Ok(new
            {
                branchId,
                preferencesJson = pref?.ValueJson ?? "{}",
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.Authenticated)
        .WithName("GetWorkspacePreferences");

        endpoints.MapPut("/api/v1/preferences", async (
            UpdatePreferencesRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateJsonObjectOrThrow(req.PreferencesJson, "preferencesJson");
            var branchId = session.BranchId!;
            var now = clock.UtcNow;

            await using var tx = await db.Database.BeginTransactionAsync(ct);
            await RowLockHelper.AcquireAdvisoryLockAsync(db, $"setting:{branchId}:workspace_preferences", ct);
            await UpsertBranchSettingAsync(db, branchId, "workspace_preferences", req.PreferencesJson, session.UserId!, now, ct);

            AuditService.AddAuditEvent(
                db,
                now,
                session.UserId,
                session.Role!,
                "preferences.updated",
                "branch",
                branchId,
                branchId,
                httpContext.TraceIdentifier,
                httpContext.Connection.RemoteIpAddress?.ToString());

            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return Results.Ok(new { branchId, preferencesJson = req.PreferencesJson });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("UpdateWorkspacePreferences");

        endpoints.MapGet("/api/v1/me/preferences", async (
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateAllowedQueryParams(httpContext.Request);
            var branchId = session.BranchId!;
            var userId = session.UserId!;
            var userKey = ResolveUserPrefsKey(userId);

            var settings = await db.Settings.AsNoTracking()
                .Where(s => s.BranchId == branchId && (s.Key == "workspace_preferences" || s.Key == userKey))
                .ToListAsync(ct);

            var branchPref = settings.FirstOrDefault(s => s.Key == "workspace_preferences");
            var userPref = settings.FirstOrDefault(s => s.Key == userKey);

            return Results.Ok(new
            {
                branchId,
                userId,
                hasPersonalOverride = userPref is not null,
                branchPreferencesJson = branchPref?.ValueJson ?? "{}",
                preferencesJson = userPref?.ValueJson ?? branchPref?.ValueJson ?? "{}",
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.Authenticated)
        .WithName("GetMyPreferences");

        endpoints.MapPut("/api/v1/me/preferences", async (
            UpdatePreferencesRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateJsonObjectOrThrow(req.PreferencesJson, "preferencesJson");
            var branchId = session.BranchId!;
            var userId = session.UserId!;
            var userKey = ResolveUserPrefsKey(userId);
            var now = clock.UtcNow;

            await using var tx = await db.Database.BeginTransactionAsync(ct);
            await RowLockHelper.AcquireAdvisoryLockAsync(db, $"setting:{branchId}:{userKey}", ct);
            await UpsertBranchSettingAsync(db, branchId, userKey, req.PreferencesJson, userId, now, ct);

            AuditService.AddAuditEvent(
                db,
                now,
                userId,
                session.Role!,
                "preferences.user_updated",
                "user",
                userId,
                branchId,
                httpContext.TraceIdentifier,
                httpContext.Connection.RemoteIpAddress?.ToString());

            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return Results.Ok(new
            {
                branchId,
                userId,
                hasPersonalOverride = true,
                preferencesJson = req.PreferencesJson,
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.Authenticated)
        .WithName("UpdateMyPreferences");

        endpoints.MapDelete("/api/v1/me/preferences", async (
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var userId = session.UserId!;
            var userKey = ResolveUserPrefsKey(userId);
            var now = clock.UtcNow;

            await using var tx = await db.Database.BeginTransactionAsync(ct);
            await RowLockHelper.AcquireAdvisoryLockAsync(db, $"setting:{branchId}:{userKey}", ct);

            var userPref = await db.Settings
                .FirstOrDefaultAsync(s => s.BranchId == branchId && s.Key == userKey, ct);
            if (userPref is not null)
            {
                db.Settings.Remove(userPref);
                AuditService.AddAuditEvent(
                    db,
                    now,
                    userId,
                    session.Role!,
                    "preferences.user_reset",
                    "user",
                    userId,
                    branchId,
                    httpContext.TraceIdentifier,
                    httpContext.Connection.RemoteIpAddress?.ToString());
                await db.SaveChangesAsync(ct);
            }
            await tx.CommitAsync(ct);

            var branchPref = await db.Settings.AsNoTracking()
                .FirstOrDefaultAsync(s => s.BranchId == branchId && s.Key == "workspace_preferences", ct);

            return Results.Ok(new
            {
                branchId,
                userId,
                hasPersonalOverride = false,
                preferencesJson = branchPref?.ValueJson ?? "{}",
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.Authenticated)
        .WithName("ResetMyPreferences");

        endpoints.MapGet("/api/v1/users", async (
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateAllowedQueryParams(httpContext.Request, "cursor", "limit", "scope");
            var limit = ApiHelpers.ParseLimit(httpContext.Request);
            var branchId = session.BranchId!;
            var scopeAll = session.Role == RoleNames.Owner
                && httpContext.Request.Query.TryGetValue("scope", out var scopeVal)
                && string.Equals(scopeVal.ToString(), "all", StringComparison.OrdinalIgnoreCase);

            var users = scopeAll
                ? await db.Users.AsNoTracking()
                    .OrderBy(u => u.CreatedAt).ThenBy(u => u.Id)
                    .Take(limit)
                    .Select(u => new
                    {
                        u.Id,
                        u.Email,
                        u.DisplayName,
                        u.Role,
                        u.Status,
                        u.MustChangePassword,
                        u.MemberId,
                        u.TrainerId,
                        u.Version,
                    })
                    .ToListAsync(ct)
                : await (
                    from u in db.Users.AsNoTracking()
                    join ub in db.UserBranches.AsNoTracking() on u.Id equals ub.UserId
                    where ub.BranchId == branchId
                    orderby u.CreatedAt, u.Id
                    select new
                    {
                        u.Id,
                        u.Email,
                        u.DisplayName,
                        u.Role,
                        u.Status,
                        u.MustChangePassword,
                        u.MemberId,
                        u.TrainerId,
                        u.Version,
                    }
                ).Take(limit).ToListAsync(ct);

            var userIds = users.Select(u => u.Id).ToList();
            var branchMap = await db.UserBranches.AsNoTracking()
                .Where(ub => userIds.Contains(ub.UserId))
                .GroupBy(ub => ub.UserId)
                .ToDictionaryAsync(g => g.Key, g => (IReadOnlyList<string>)g.Select(x => x.BranchId).ToList(), ct);

            var items = users.Select(u => new
            {
                u.Id,
                u.Email,
                u.DisplayName,
                u.Role,
                u.Status,
                u.MustChangePassword,
                u.MemberId,
                u.TrainerId,
                u.Version,
                branchIds = branchMap.GetValueOrDefault(u.Id, Array.Empty<string>()),
            }).ToList();

            return Results.Ok(new { items, nextCursor = (string?)null });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("ListUsers");

        endpoints.MapPost("/api/v1/users", async (
            CreateUserRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(req.Email) || string.IsNullOrWhiteSpace(req.DisplayName) || !RoleNames.IsValid(req.Role))
            {
                throw new DomainException(ProblemTypes.ValidationError, "Valid email, displayName, and role are required.", 422);
            }
            ApiHelpers.ValidateMaxLength(req.Email, 200, "email");
            ApiHelpers.ValidateMaxLength(req.DisplayName, 200, "displayName");

            if (session.Role == RoleNames.Manager && req.Role is RoleNames.Owner or RoleNames.Manager)
            {
                throw new DomainException("https://forge.invalid/problems/forbidden", "Managers cannot create Owner or Manager accounts.", 403);
            }

            IReadOnlyList<string> assignedBranchIds;
            if (req.BranchIds is { Count: > 0 })
            {
                assignedBranchIds = req.BranchIds.Where(b => !string.IsNullOrWhiteSpace(b)).Select(b => b.Trim()).Distinct().ToList();
                if (assignedBranchIds.Count == 0)
                {
                    assignedBranchIds = [session.BranchId!];
                }
                if (session.Role != RoleNames.Owner && assignedBranchIds.Any(b => b != session.BranchId))
                {
                    throw new DomainException("https://forge.invalid/problems/forbidden", "Only Owners can assign users to other branches.", 403);
                }
                var existingCount = await db.Branches.CountAsync(b => assignedBranchIds.Contains(b.Id), ct);
                if (existingCount != assignedBranchIds.Count)
                {
                    throw new DomainException(ProblemTypes.ValidationError, "One or more selected branches do not exist.", 422);
                }
            }
            else
            {
                assignedBranchIds = [session.BranchId!];
            }

            if (req.MemberId is not null)
            {
                if (req.Role != RoleNames.Member)
                {
                    throw new DomainException(ProblemTypes.ValidationError, "memberId can only be linked to member role accounts.", 422);
                }
                var linkedMember = await db.Members.AsNoTracking()
                    .FirstOrDefaultAsync(m => m.Id == req.MemberId && assignedBranchIds.Contains(m.BranchId) && m.Status != "anonymized", ct);
                if (linkedMember is null)
                {
                    throw new DomainException(ProblemTypes.ValidationError, "Linked member not found in assigned branch.", 422);
                }
            }
            if (req.TrainerId is not null)
            {
                if (req.Role != RoleNames.Trainer)
                {
                    throw new DomainException(ProblemTypes.ValidationError, "trainerId can only be linked to trainer role accounts.", 422);
                }
                var linkedTrainer = await db.Trainers.AsNoTracking()
                    .FirstOrDefaultAsync(t => t.Id == req.TrainerId && assignedBranchIds.Contains(t.BranchId) && t.Status == "active", ct);
                if (linkedTrainer is null)
                {
                    throw new DomainException(ProblemTypes.ValidationError, "Linked active trainer not found in assigned branch.", 422);
                }
            }

            var emailLower = req.Email.Trim().ToLowerInvariant();
            if (await db.Users.AnyAsync(u => u.Email.ToLower() == emailLower, ct))
            {
                throw new DomainException("https://forge.invalid/problems/conflict", "A user with this email already exists.", 409);
            }

            var tempPassword = $"Tmp!{SessionTokenHelper.GenerateRawToken()[..12]}";
            var now = clock.UtcNow;
            var user = new User
            {
                Id = $"usr_{Guid.NewGuid():N}",
                Email = emailLower,
                DisplayName = req.DisplayName.Trim(),
                PasswordHash = PasswordHasherService.HashPassword(tempPassword),
                Role = req.Role,
                Status = "active",
                MustChangePassword = true,
                SecurityStamp = Guid.NewGuid().ToString("N"),
                MemberId = req.MemberId,
                TrainerId = req.TrainerId,
                Version = 1,
                CreatedAt = now,
            };

            db.Users.Add(user);
            foreach (var bid in assignedBranchIds)
            {
                db.UserBranches.Add(new UserBranch { UserId = user.Id, BranchId = bid });
            }

            AuditService.AddAuditEvent(
                db,
                now,
                session.UserId,
                session.Role!,
                "user.created",
                "user",
                user.Id,
                session.BranchId!,
                httpContext.TraceIdentifier,
                httpContext.Connection.RemoteIpAddress?.ToString(),
                new Dictionary<string, object?> { ["targetUserId"] = user.Id, ["role"] = user.Role, ["branches"] = string.Join(",", assignedBranchIds) });

            await db.SaveChangesAsync(ct);

            ApiHelpers.ApplyNoStoreHeaders(httpContext);
            return Results.Created($"/api/v1/users/{user.Id}", new
            {
                user = new { user.Id, user.Email, user.DisplayName, user.Role, user.Status, user.MustChangePassword, user.Version, branchIds = assignedBranchIds },
                temporaryPassword = tempPassword,
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("CreateUser");

        endpoints.MapPut("/api/v1/users/{id}/branches", async (
            string id,
            UpdateUserBranchesRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var nextBranches = req.BranchIds?
                .Where(b => !string.IsNullOrWhiteSpace(b))
                .Select(b => b.Trim())
                .Distinct()
                .ToList() ?? [];

            if (nextBranches.Count == 0)
            {
                throw new DomainException(ProblemTypes.ValidationError, "At least one branch must remain assigned.", 422);
            }

            var validCount = await db.Branches.CountAsync(b => nextBranches.Contains(b.Id), ct);
            if (validCount != nextBranches.Count)
            {
                throw new DomainException(ProblemTypes.ValidationError, "One or more selected branches do not exist.", 422);
            }

            var target = await db.Users.FirstOrDefaultAsync(u => u.Id == id, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "User not found.", 404);

            var currentLinks = await db.UserBranches.Where(ub => ub.UserId == target.Id).ToListAsync(ct);
            var toRemove = currentLinks.Where(ub => !nextBranches.Contains(ub.BranchId)).ToList();
            if (target.Role == RoleNames.Owner && target.Status == "active")
            {
                foreach (var rem in toRemove)
                {
                    var ownersInBranch = await (
                        from u in db.Users
                        join ub in db.UserBranches on u.Id equals ub.UserId
                        where ub.BranchId == rem.BranchId && u.Role == RoleNames.Owner && u.Status == "active"
                        select u.Id
                    ).CountAsync(ct);
                    if (ownersInBranch <= 1)
                    {
                        throw new DomainException("https://forge.invalid/problems/last-owner", "At least one active Owner must remain assigned to each branch.", 409);
                    }
                }
            }

            foreach (var rem in toRemove)
            {
                db.UserBranches.Remove(rem);
            }

            var currentSet = currentLinks.Select(ub => ub.BranchId).ToHashSet();
            foreach (var bid in nextBranches)
            {
                if (!currentSet.Contains(bid))
                {
                    db.UserBranches.Add(new UserBranch { UserId = target.Id, BranchId = bid });
                }
            }

            var sessions = await db.Sessions
                .Where(s => s.UserId == target.Id && s.RevokedAt == null && s.ActiveBranchId != null && !nextBranches.Contains(s.ActiveBranchId))
                .ToListAsync(ct);
            foreach (var s in sessions)
            {
                s.ActiveBranchId = nextBranches[0];
            }

            AuditService.AddAuditEvent(
                db,
                clock.UtcNow,
                session.UserId,
                session.Role!,
                "user.branches_updated",
                "user",
                target.Id,
                session.BranchId!,
                httpContext.TraceIdentifier,
                httpContext.Connection.RemoteIpAddress?.ToString(),
                new Dictionary<string, object?> { ["targetUserId"] = target.Id, ["branches"] = string.Join(",", nextBranches) });

            await db.SaveChangesAsync(ct);
            return Results.Ok(new { userId = target.Id, branchIds = nextBranches });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("UpdateUserBranches");

        endpoints.MapPatch("/api/v1/users/{id}", async (
            string id,
            PatchUserRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branchId = session.BranchId!;

            var target = await LoadManageableTargetUserAsync(db, session, id, "Managers cannot edit Owners or other Managers.", ct);

            ApiHelpers.RequireIfMatch(httpContext.Request, target.Version);

            if (req.Role is not null)
            {
                if (target.Id == session.UserId)
                {
                    throw new DomainException("https://forge.invalid/problems/forbidden", "Users cannot change their own role.", 403);
                }
                if (session.Role != RoleNames.Owner)
                {
                    throw new DomainException("https://forge.invalid/problems/forbidden", "Only Owners can change user roles.", 403);
                }
                if (!RoleNames.IsValid(req.Role))
                {
                    throw new DomainException(ProblemTypes.ValidationError, "Unknown role.", 422);
                }

                if (target.Role == RoleNames.Owner && req.Role != RoleNames.Owner)
                {
                    await EnsureActiveOwnerRemainsAcrossAllBranchesAsync(db, target.Id, ct);
                }

                target.Role = req.Role;
                target.SecurityStamp = Guid.NewGuid().ToString("N");
                var sessions = await db.Sessions.Where(s => s.UserId == target.Id && s.RevokedAt == null).ToListAsync(ct);
                foreach (var s in sessions)
                {
                    s.RevokedAt = clock.UtcNow;
                    s.RevokeReason = "role_changed";
                }
            }

            if (!string.IsNullOrWhiteSpace(req.DisplayName))
            {
                ApiHelpers.ValidateMaxLength(req.DisplayName, 200, "displayName");
                target.DisplayName = req.DisplayName.Trim();
            }

            target.Version += 1;
            AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "user.updated", "user", target.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["targetUserId"] = target.Id, ["role"] = target.Role });

            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            ApiHelpers.SetETag(httpContext.Response, target.Version);
            return Results.Ok(new { target.Id, target.DisplayName, target.Role, target.Status, target.Version });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("UpdateUser");

        endpoints.MapPost("/api/v1/users/{id}/disable", async (
            string id,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branchId = session.BranchId!;
            var target = await LoadManageableTargetUserAsync(db, session, id, "Managers cannot disable Owners or other Managers.", ct);

            if (target.Role == RoleNames.Owner && target.Status == "active")
            {
                await EnsureActiveOwnerRemainsAcrossAllBranchesAsync(db, target.Id, ct);
            }

            var now = clock.UtcNow;
            target.Status = "disabled";
            target.SecurityStamp = Guid.NewGuid().ToString("N");
            target.Version += 1;

            var sessions = await db.Sessions.Where(s => s.UserId == target.Id && s.RevokedAt == null).ToListAsync(ct);
            foreach (var s in sessions)
            {
                s.RevokedAt = now;
                s.RevokeReason = "account_disabled";
            }

            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "user.disabled", "user", target.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["targetUserId"] = target.Id });
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return Results.Ok(new { target.Id, target.Status });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("DisableUser");

        endpoints.MapPost("/api/v1/users/{id}/enable", async (
            string id,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var target = await LoadManageableTargetUserAsync(db, session, id, "Managers cannot enable Owners or other Managers.", ct);

            target.Status = "active";
            target.FailedLoginCount = 0;
            target.LockedUntil = null;
            target.Version += 1;
            AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "user.enabled", "user", target.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);
            return Results.Ok(new { target.Id, target.Status });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("EnableUser");

        endpoints.MapPost("/api/v1/users/{id}/reset-password", async (
            string id,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var target = await LoadManageableTargetUserAsync(db, session, id, "Managers cannot reset Owner or Manager passwords.", ct);

            if (target.Id == session.UserId)
            {
                throw new DomainException("https://forge.invalid/problems/forbidden", "Use change-password for your own account.", 403);
            }

            // Guardrail G-05: Admin reset sets must_change_password = true & revokes active sessions
            var tempPassword = $"Tmp!{SessionTokenHelper.GenerateRawToken()[..12]}";
            var now = clock.UtcNow;
            target.PasswordHash = PasswordHasherService.HashPassword(tempPassword);
            target.MustChangePassword = true;
            target.SecurityStamp = Guid.NewGuid().ToString("N");
            target.Version += 1;

            var sessions = await db.Sessions.Where(s => s.UserId == target.Id && s.RevokedAt == null).ToListAsync(ct);
            foreach (var s in sessions)
            {
                s.RevokedAt = now;
                s.RevokeReason = "admin_password_reset";
            }

            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "user.password_reset", "user", target.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["targetUserId"] = target.Id });
            await db.SaveChangesAsync(ct);
            ApiHelpers.ApplyNoStoreHeaders(httpContext);
            return Results.Ok(new { target.Id, temporaryPassword = tempPassword, mustChangePassword = true });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("ResetUserPassword");

        endpoints.MapGet("/api/v1/users/{id}/sessions", async (
            string id,
            ForgeDbContext db,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var userExists = await db.UserBranches.AnyAsync(ub => ub.UserId == id && ub.BranchId == branchId, ct);
            if (!userExists) throw new DomainException("https://forge.invalid/problems/not-found", "User not found.", 404);

            var rawSessions = await db.Sessions
                .Where(s => s.UserId == id && s.RevokedAt == null)
                .OrderByDescending(s => s.LastSeenAt)
                .ToListAsync(ct);

            var items = rawSessions.Select(s => new
            {
                id = s.Id[..8],
                sessionId = s.Id,
                createdAt = s.CreatedAt.ToString(),
                lastSeenAt = s.LastSeenAt.ToString(),
                idleExpiresAt = s.IdleExpiresAt.ToString(),
                absoluteExpiresAt = s.AbsoluteExpiresAt.ToString(),
                s.ClientSummary,
            }).ToList();

            return Results.Ok(new { items });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("ListUserSessions");

        endpoints.MapPost("/api/v1/users/{id}/sessions/{sessionId}/revoke", async (
            string id,
            string sessionId,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var userExists = await db.UserBranches.AnyAsync(ub => ub.UserId == id && ub.BranchId == branchId, ct);
            if (!userExists) throw new DomainException("https://forge.invalid/problems/not-found", "User not found.", 404);

            var targetSession = await db.Sessions.FirstOrDefaultAsync(s => s.UserId == id && s.Id == sessionId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Session not found.", 404);

            var now = clock.UtcNow;
            targetSession.RevokedAt = now;
            targetSession.RevokeReason = "owner_revoked";
            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "session.revoked", "session", targetSession.Id[..8], branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["targetUserId"] = id });
            await db.SaveChangesAsync(ct);
            return Results.Ok(new { revoked = true });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("RevokeUserSession");

        endpoints.MapGet("/api/v1/audit", async (
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateAllowedQueryParams(httpContext.Request, "from", "to", "actor", "entity", "cursor", "limit");
            var limit = ApiHelpers.ParseLimit(httpContext.Request);
            var branchId = session.BranchId!;

            var query = db.AuditEvents.Where(a => a.BranchId == branchId);
            if (httpContext.Request.Query.TryGetValue("actor", out var actor) && !string.IsNullOrWhiteSpace(actor))
            {
                query = query.Where(a => a.ActorUserId == actor.ToString());
            }
            if (httpContext.Request.Query.TryGetValue("entity", out var entity) && !string.IsNullOrWhiteSpace(entity))
            {
                query = query.Where(a => a.EntityType == entity.ToString());
            }

            var items = await query
                .OrderByDescending(a => a.OccurredAt)
                .ThenByDescending(a => a.Id)
                .Take(limit)
                .Select(a => new
                {
                    a.Id,
                    occurredAt = a.OccurredAt.ToString(),
                    a.ActorUserId,
                    a.ActorRole,
                    a.Action,
                    a.EntityType,
                    a.EntityId,
                    a.MetadataJson,
                    a.RequestId,
                })
                .ToListAsync(ct);

            return Results.Ok(new { items, nextCursor = (string?)null });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("ListAuditEvents");

        return endpoints;
    }

    private static string ResolveUserPrefsKey(string userId)
    {
        var key = $"user_prefs:{userId}";
        if (key.Length <= 100) return key;
        return $"user_prefs_h:{Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(userId)))}";
    }

    private static async Task<User> LoadManageableTargetUserAsync(
        ForgeDbContext db,
        ICurrentSessionContext session,
        string targetUserId,
        string managerForbiddenMessage,
        CancellationToken ct)
    {
        var branchId = session.BranchId!;
        var target = await (
            from u in db.Users
            join ub in db.UserBranches on u.Id equals ub.UserId
            where u.Id == targetUserId && ub.BranchId == branchId
            select u
        ).FirstOrDefaultAsync(ct) ?? throw new DomainException("https://forge.invalid/problems/not-found", "User not found.", 404);

        if (session.Role == RoleNames.Manager)
        {
            if (target.Role is RoleNames.Owner or RoleNames.Manager)
            {
                throw new DomainException("https://forge.invalid/problems/forbidden", managerForbiddenMessage, 403);
            }
            var hasOtherBranch = await db.UserBranches.AnyAsync(ub => ub.UserId == target.Id && ub.BranchId != branchId, ct);
            if (hasOtherBranch)
            {
                throw new DomainException("https://forge.invalid/problems/forbidden", "Managers cannot modify multi-branch accounts.", 403);
            }
        }

        return target;
    }

    private static async Task EnsureActiveOwnerRemainsAcrossAllBranchesAsync(
        ForgeDbContext db,
        string userId,
        CancellationToken ct)
    {
        var branchIds = await db.UserBranches
            .Where(ub => ub.UserId == userId)
            .Select(ub => ub.BranchId)
            .OrderBy(id => id)
            .Distinct()
            .ToListAsync(ct);

        foreach (var bid in branchIds)
        {
            await RowLockHelper.AcquireAdvisoryLockAsync(db, $"owner-guard:{bid}", ct);
            var activeOwners = await (
                from u in db.Users
                join ub in db.UserBranches on u.Id equals ub.UserId
                where ub.BranchId == bid && u.Role == RoleNames.Owner && u.Status == "active"
                select u.Id
            ).CountAsync(ct);
            if (activeOwners <= 1)
            {
                throw new DomainException("https://forge.invalid/problems/last-owner", "At least one active Owner must remain in every assigned branch.", 409);
            }
        }
    }

    private static async Task UpsertBranchSettingAsync(
        ForgeDbContext db,
        string branchId,
        string key,
        string valueJson,
        string userId,
        Instant now,
        CancellationToken ct)
    {
        var setting = await db.Settings.FirstOrDefaultAsync(s => s.BranchId == branchId && s.Key == key, ct);
        if (setting is not null)
        {
            setting.ValueJson = valueJson;
            setting.Version += 1;
            setting.UpdatedBy = userId;
            setting.UpdatedAt = now;
        }
        else
        {
            db.Settings.Add(new Setting
            {
                BranchId = branchId,
                Key = key,
                ValueJson = valueJson,
                Version = 1,
                UpdatedBy = userId,
                UpdatedAt = now,
            });
        }
    }
}
