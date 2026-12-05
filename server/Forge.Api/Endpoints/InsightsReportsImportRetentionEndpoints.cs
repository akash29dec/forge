using System.Text;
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
using Forge.Infrastructure.Security;
using Forge.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using NodaTime.Text;

namespace Forge.Api.Endpoints;

public sealed record ApplyImportRequest(bool Confirm, int ExpectedValidRowCount);

public sealed record ConfirmRetentionDeleteRequest(IReadOnlyList<string> MemberIds);

public sealed record CreateLegalHoldRequest(string MemberId, string Reason);

public sealed record ResolveIncidentRequest(string ResolutionNote);

public static class InsightsReportsImportRetentionEndpoints
{
    public static IEndpointRouteBuilder MapInsightsReportsImportRetentionEndpoints(this IEndpointRouteBuilder endpoints)
    {
        // Insights (AC-042, AC-102)
        endpoints.MapGet("/api/v1/insights/summary", async (
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateAllowedQueryParams(httpContext.Request, "period");
            var period = httpContext.Request.Query["period"].ToString();
            if (string.IsNullOrWhiteSpace(period)) period = "30d";
            if (period is not ("7d" or "30d" or "90d" or "ytd"))
            {
                throw new DomainException(ProblemTypes.ValidationError, "period must be one of 7d, 30d, 90d, ytd.", 422);
            }

            var branchId = session.BranchId!;
            var branch = await db.Branches.AsNoTracking().FirstAsync(b => b.Id == branchId, ct);
            var today = GymDay.FromUtcInstant(clock.UtcNow, branch.TimeZone);
            var startDay = period switch
            {
                "7d" => today.PlusDays(-6),
                "30d" => today.PlusDays(-29),
                "90d" => today.PlusDays(-89),
                _ => new LocalDate(today.Month >= branch.FinancialYearStartMonth ? today.Year : today.Year - 1, branch.FinancialYearStartMonth, 1),
            };

            var zone = DateTimeZoneProviders.Tzdb[branch.TimeZone];
            var fromInstant = zone.AtStartOfDay(startDay).ToInstant();
            var toInstant = zone.AtStartOfDay(today.PlusDays(1)).ToInstant();

            var grossPayments = await db.Payments
                .Where(p => p.BranchId == branchId && p.ReceivedAt >= fromInstant && p.ReceivedAt < toInstant)
                .SumAsync(p => (long?)p.AmountMinor, ct) ?? 0;
            var refundsTotal = await db.Refunds
                .Where(r => r.BranchId == branchId && r.CreatedAt >= fromInstant && r.CreatedAt < toInstant)
                .SumAsync(r => (long?)r.AmountMinor, ct) ?? 0;
            var expensesTotal = await db.Expenses
                .Where(e => e.BranchId == branchId && e.ExpenseDate >= startDay && e.ExpenseDate <= today)
                .SumAsync(e => (long?)e.AmountMinor, ct) ?? 0;
            var checkInsCount = await db.Attendances
                .CountAsync(a => a.BranchId == branchId && a.GymDay >= startDay && a.GymDay <= today, ct);

            var dailySeries = await db.Attendances
                .Where(a => a.BranchId == branchId && a.GymDay >= startDay && a.GymDay <= today)
                .GroupBy(a => a.GymDay)
                .OrderBy(g => g.Key)
                .Select(g => new { day = g.Key.ToString("yyyy-MM-dd", null), count = g.Count() })
                .ToListAsync(ct);

            return Results.Ok(new
            {
                period,
                fromDay = startDay.ToString("yyyy-MM-dd", null),
                toDay = today.ToString("yyyy-MM-dd", null),
                currency = branch.Currency,
                netCashCollectedMinor = grossPayments - refundsTotal,
                grossPaymentsMinor = grossPayments,
                refundsMinor = refundsTotal,
                netExpensesMinor = expensesTotal,
                checkInsCount,
                attendanceSeries = dailySeries,
                source = "payments, refunds, expenses, attendance",
                limitations = "As recorded in Forge; excludes external bank reconciliation.",
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("GetInsightsSummary");

        endpoints.MapGet("/api/v1/insights/attention-list", async (
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var branch = await db.Branches.AsNoTracking().FirstAsync(b => b.Id == branchId, ct);
            var today = GymDay.FromUtcInstant(clock.UtcNow, branch.TimeZone);

            var overdueMaintenance = await db.MaintenanceTasks
                .Where(t => t.BranchId == branchId && t.Status != "done" && t.DueOn < today)
                .CountAsync(ct);
            var openIncidents = await db.ReconciliationIncidents
                .Where(i => i.BranchId == branchId && i.Status == "open")
                .CountAsync(ct);
            var dueFollowUps = await db.Leads
                .Where(l => l.BranchId == branchId && l.FollowUpOn != null && l.FollowUpOn <= today && l.Stage != "won" && l.Stage != "lost")
                .CountAsync(ct);

            return Results.Ok(new
            {
                ruleLabel = "Rule-based operational attention checklist (no AI/ML predictions)",
                overdueMaintenanceCount = overdueMaintenance,
                openReconciliationIncidentsCount = openIncidents,
                dueLeadFollowUpsCount = dueFollowUps,
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("GetInsightsAttentionList");

        // Reports (AC-039, AC-040, AC-145)
        endpoints.MapGet("/api/v1/reports/{name}", async (
            string name,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateAllowedQueryParams(httpContext.Request, "from", "to", "format");
            var branchId = session.BranchId!;
            var branch = await db.Branches.AsNoTracking().FirstAsync(b => b.Id == branchId, ct);
            var today = GymDay.FromUtcInstant(clock.UtcNow, branch.TimeZone);

            var fromDay = httpContext.Request.Query.TryGetValue("from", out var fRaw) && LocalDatePattern.Iso.Parse(fRaw.ToString()) is { Success: true } fP
                ? fP.Value
                : today.PlusDays(-29);
            var toDay = httpContext.Request.Query.TryGetValue("to", out var tRaw) && LocalDatePattern.Iso.Parse(tRaw.ToString()) is { Success: true } tP
                ? tP.Value
                : today;
            if (toDay < fromDay) throw new DomainException(ProblemTypes.ValidationError, "'to' must be >= 'from'.", 422);

            var format = httpContext.Request.Query["format"].ToString();
            if (string.IsNullOrWhiteSpace(format)) format = "json";

            var zone = DateTimeZoneProviders.Tzdb[branch.TimeZone];
            var fromInstant = zone.AtStartOfDay(fromDay).ToInstant();
            var toInstant = zone.AtStartOfDay(toDay.PlusDays(1)).ToInstant();

            if (name == "cash_summary")
            {
                var payList = await db.Payments.AsNoTracking()
                    .Where(p => p.BranchId == branchId && p.ReceivedAt >= fromInstant && p.ReceivedAt < toInstant)
                    .OrderBy(p => p.ReceivedAt)
                    .Select(p => new { p.Id, p.AmountMinor, p.Currency, p.Method, p.ReceivedAt })
                    .ToListAsync(ct);
                var refList = await db.Refunds.AsNoTracking()
                    .Where(r => r.BranchId == branchId && r.CreatedAt >= fromInstant && r.CreatedAt < toInstant)
                    .OrderBy(r => r.CreatedAt)
                    .Select(r => new { r.Id, r.AmountMinor, r.Reason, r.CreatedAt })
                    .ToListAsync(ct);
                var gross = payList.Sum(p => p.AmountMinor);
                var refTotal = refList.Sum(r => r.AmountMinor);
                var net = gross - refTotal;

                AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "report.exported", "report", name, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["format"] = format });
                await db.SaveChangesAsync(ct);

                if (format == "csv")
                {
                    var csv = CsvExportWriter.WriteRows(
                        ["type", "id", "amount_minor", "currency", "method_or_reason", "timestamp"],
                        payList.Select(p => (IEnumerable<string?>)["payment", p.Id, p.AmountMinor.ToString(), p.Currency, p.Method, p.ReceivedAt.ToString()])
                            .Concat(refList.Select(r => (IEnumerable<string?>)["refund", r.Id, (-r.AmountMinor).ToString(), branch.Currency, r.Reason, r.CreatedAt.ToString()])));
                    return Results.File(csv, "text/csv", $"forge-cash-summary-{fromDay:yyyy-MM-dd}.csv");
                }

                return Results.Ok(new
                {
                    report = name,
                    timeZone = branch.TimeZone,
                    currency = branch.Currency,
                    from = fromDay.ToString("yyyy-MM-dd", null),
                    to = toDay.ToString("yyyy-MM-dd", null),
                    grossPaymentsMinor = gross,
                    refundsMinor = refTotal,
                    netCashMinor = net,
                    rows = payList.Select(p => new { kind = "payment", p.Id, p.AmountMinor, p.Method, timestamp = p.ReceivedAt.ToString() }),
                });
            }

            if (name == "outstanding_balances")
            {
                var invs = await db.Invoices.Where(i => i.BranchId == branchId && i.Status != "void").OrderBy(i => i.DueDate).ToListAsync(ct);
                var invIds = invs.Select(i => i.Id).ToList();
                var allocs = await db.PaymentAllocations.Where(a => invIds.Contains(a.InvoiceId)).GroupBy(a => a.InvoiceId).Select(g => new { InvoiceId = g.Key, Net = g.Sum(x => x.AmountMinor) }).ToDictionaryAsync(x => x.InvoiceId, x => x.Net, ct);
                var rows = invs.Select(i => new { i.Id, i.Number, i.MemberId, dueDate = i.DueDate.ToString("yyyy-MM-dd", null), i.TotalMinor, outstandingMinor = i.TotalMinor - allocs.GetValueOrDefault(i.Id, 0), i.Currency })
                    .Where(x => x.outstandingMinor > 0).ToList();

                AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "report.exported", "report", name, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["format"] = format });
                await db.SaveChangesAsync(ct);

                if (format == "csv")
                {
                    var csv = CsvExportWriter.WriteRows(
                        ["invoice_number", "member_id", "due_date", "total_minor", "outstanding_minor", "currency"],
                        rows.Select(r => (IEnumerable<string?>)[r.Number, r.MemberId, r.dueDate, r.TotalMinor.ToString(), r.outstandingMinor.ToString(), r.Currency]));
                    return Results.File(csv, "text/csv", "forge-outstanding-balances.csv");
                }

                return Results.Ok(new { report = name, timeZone = branch.TimeZone, currency = branch.Currency, totalOutstandingMinor = rows.Sum(r => r.outstandingMinor), rows });
            }

            if (name == "lead_funnel")
            {
                var grouped = await db.Leads.Where(l => l.BranchId == branchId).GroupBy(l => l.Stage).Select(g => new { stage = g.Key, count = g.Count() }).ToListAsync(ct);
                var activitiesCount = await db.LeadActivities.CountAsync(a => a.BranchId == branchId, ct);
                if (format == "csv")
                {
                    var csv = CsvExportWriter.WriteRows(
                        ["stage", "count"],
                        grouped.Select(g => (IEnumerable<string?>)[g.stage, g.count.ToString()]));
                    return Results.File(csv, "text/csv", $"forge-lead-funnel-{fromDay:yyyy-MM-dd}-to-{toDay:yyyy-MM-dd}.csv");
                }
                return Results.Ok(new { report = name, stages = grouped, activitiesCount });
            }

            if (name == "membership_status")
            {
                var allMembers = await db.Members.Where(m => m.BranchId == branchId && m.Status != "anonymized").OrderBy(m => m.MemberCode).ToListAsync(ct);
                var memIds = allMembers.Select(m => m.Id).ToList();
                var allMs = await db.Memberships.Where(ms => ms.BranchId == branchId && memIds.Contains(ms.MemberId)).ToListAsync(ct);
                var rows = allMembers.Select(m =>
                {
                    var msForMem = allMs.Where(x => x.MemberId == m.Id).ToList();
                    var access = MembershipLifecycle.DeriveMemberAccessStatus(m.Status, msForMem, today);
                    return new { m.Id, m.MemberCode, name = $"{m.FirstName} {m.LastName}", accessStatus = access };
                }).ToList();

                AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "report.exported", "report", name, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["format"] = format, ["rowCount"] = rows.Count });
                await db.SaveChangesAsync(ct);

                if (format == "csv")
                {
                    var csv = CsvExportWriter.WriteRows(
                        ["member_code", "member_name", "access_status"],
                        rows.Select(r => (IEnumerable<string?>)[r.MemberCode, r.name, r.accessStatus]));
                    return Results.File(csv, "text/csv", $"forge-membership-status-{today:yyyy-MM-dd}.csv");
                }
                return Results.Ok(new { report = name, timeZone = branch.TimeZone, asOf = today.ToString("yyyy-MM-dd", null), rows });
            }

            if (name == "renewals")
            {
                var windowMin = today.PlusDays(-14);
                var windowMax = today.PlusDays(14);
                var msDue = await db.Memberships
                    .Where(m => m.BranchId == branchId && (m.Status == "active" || m.Status == "expired") && !m.CancelEffectiveDate.HasValue && m.EndDate >= windowMin && m.EndDate <= windowMax)
                    .OrderBy(m => m.EndDate)
                    .ToListAsync(ct);
                var memIds = msDue.Select(m => m.MemberId).Distinct().ToList();
                var memMap = await db.Members.Where(m => memIds.Contains(m.Id) && m.Status != "anonymized").ToDictionaryAsync(m => m.Id, ct);
                var rows = msDue.Where(m => memMap.ContainsKey(m.MemberId)).Select(m => new
                {
                    membershipId = m.Id,
                    m.MemberId,
                    memberCode = memMap[m.MemberId].MemberCode,
                    memberName = $"{memMap[m.MemberId].FirstName} {memMap[m.MemberId].LastName}",
                    endDate = m.EndDate.ToString("yyyy-MM-dd", null),
                    m.Status,
                }).ToList();

                AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "report.exported", "report", name, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["format"] = format, ["rowCount"] = rows.Count });
                await db.SaveChangesAsync(ct);

                if (format == "csv")
                {
                    var csv = CsvExportWriter.WriteRows(
                        ["member_code", "member_name", "end_date", "status"],
                        rows.Select(r => (IEnumerable<string?>)[r.memberCode, r.memberName, r.endDate, r.Status]));
                    return Results.File(csv, "text/csv", $"forge-renewals-{today:yyyy-MM-dd}.csv");
                }
                return Results.Ok(new { report = name, timeZone = branch.TimeZone, rows });
            }

            if (name == "attendance")
            {
                var rows = await (
                    from a in db.Attendances
                    join m in db.Members on a.MemberId equals m.Id
                    where a.BranchId == branchId && a.GymDay >= fromDay && a.GymDay <= toDay
                    orderby a.CheckedInAt descending
                    select new { a.Id, m.MemberCode, memberName = $"{m.FirstName} {m.LastName}", gymDay = a.GymDay.ToString("yyyy-MM-dd", null), a.Source, checkedInAt = a.CheckedInAt.ToString() }
                ).ToListAsync(ct);

                AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "report.exported", "report", name, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["format"] = format, ["rowCount"] = rows.Count });
                await db.SaveChangesAsync(ct);

                if (format == "csv")
                {
                    var csv = CsvExportWriter.WriteRows(
                        ["member_code", "member_name", "gym_day", "source", "checked_in_at"],
                        rows.Select(r => (IEnumerable<string?>)[r.MemberCode, r.memberName, r.gymDay, r.Source, r.checkedInAt]));
                    return Results.File(csv, "text/csv", $"forge-attendance-{fromDay:yyyy-MM-dd}-to-{toDay:yyyy-MM-dd}.csv");
                }
                return Results.Ok(new { report = name, timeZone = branch.TimeZone, from = fromDay.ToString("yyyy-MM-dd", null), to = toDay.ToString("yyyy-MM-dd", null), rows });
            }

            if (name == "class_bookings")
            {
                var rows = await (
                    from b in db.Bookings
                    join c in db.Classes on b.ClassId equals c.Id
                    join m in db.Members on b.MemberId equals m.Id
                    where b.BranchId == branchId && c.StartsAt >= fromInstant && c.StartsAt < toInstant
                    orderby c.StartsAt
                    select new { b.Id, className = c.Name, startsAt = c.StartsAt.ToString(), m.MemberCode, memberName = $"{m.FirstName} {m.LastName}", b.Status }
                ).ToListAsync(ct);

                AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "report.exported", "report", name, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["format"] = format, ["rowCount"] = rows.Count });
                await db.SaveChangesAsync(ct);

                if (format == "csv")
                {
                    var csv = CsvExportWriter.WriteRows(
                        ["class_name", "starts_at", "member_code", "member_name", "status"],
                        rows.Select(r => (IEnumerable<string?>)[r.className, r.startsAt, r.MemberCode, r.memberName, r.Status]));
                    return Results.File(csv, "text/csv", $"forge-class-bookings-{fromDay:yyyy-MM-dd}-to-{toDay:yyyy-MM-dd}.csv");
                }
                return Results.Ok(new { report = name, timeZone = branch.TimeZone, from = fromDay.ToString("yyyy-MM-dd", null), to = toDay.ToString("yyyy-MM-dd", null), rows });
            }

            if (name == "expenses")
            {
                var rows = await db.Expenses
                    .Where(e => e.BranchId == branchId && e.ExpenseDate >= fromDay && e.ExpenseDate <= toDay)
                    .OrderBy(e => e.ExpenseDate)
                    .Select(e => new { e.Id, e.Category, e.AmountMinor, e.Currency, expenseDate = e.ExpenseDate.ToString("yyyy-MM-dd", null), e.Supplier, e.Reference, e.ReversesExpenseId, e.ReversalReason })
                    .ToListAsync(ct);

                AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "report.exported", "report", name, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["format"] = format, ["rowCount"] = rows.Count });
                await db.SaveChangesAsync(ct);

                if (format == "csv")
                {
                    var csv = CsvExportWriter.WriteRows(
                        ["id", "category", "amount_minor", "currency", "expense_date", "supplier", "reference", "reverses_expense_id", "reversal_reason"],
                        rows.Select(r => (IEnumerable<string?>)[r.Id, r.Category, r.AmountMinor.ToString(), r.Currency, r.expenseDate, r.Supplier, r.Reference, r.ReversesExpenseId, r.ReversalReason]));
                    return Results.File(csv, "text/csv", $"forge-expenses-{fromDay:yyyy-MM-dd}-to-{toDay:yyyy-MM-dd}.csv");
                }
                return Results.Ok(new { report = name, timeZone = branch.TimeZone, currency = branch.Currency, netExpensesMinor = rows.Sum(r => r.AmountMinor), rows });
            }

            throw new DomainException(ProblemTypes.ValidationError, $"Unknown report '{name}'.", 422);
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("GenerateReport");

        // CSV Import Preview & Apply (AC-051, AC-052, AC-105, AC-106, AC-145; D-28 Owner confirm)
        endpoints.MapPost("/api/v1/imports/members/preview", async (
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            byte[] csvBytes;
            if (httpContext.Request.HasFormContentType)
            {
                var form = await httpContext.Request.ReadFormAsync(ct);
                var file = form.Files.FirstOrDefault() ?? throw new DomainException(ProblemTypes.ValidationError, "CSV file upload required.", 422);
                if (file.Length > CsvImportService.MaxFileBytes)
                    throw new DomainException(ProblemTypes.ValidationError, "CSV exceeds 5 MiB limit.", 422);
                using var ms = new MemoryStream();
                await file.CopyToAsync(ms, ct);
                csvBytes = ms.ToArray();
            }
            else
            {
                using var ms = new MemoryStream();
                await httpContext.Request.Body.CopyToAsync(ms, ct);
                csvBytes = ms.ToArray();
            }

            var branchId = session.BranchId!;
            var branch = await db.Branches.AsNoTracking().FirstAsync(b => b.Id == branchId, ct);
            var previewRes = await CsvImportService.ParseAndValidateAsync(db, branchId, branch.DefaultCountryCode, csvBytes, ct);
            var now = clock.UtcNow;

            var preview = new ImportPreview
            {
                Id = $"imp_{Guid.NewGuid():N}",
                BranchId = branchId,
                CreatedBy = session.UserId!,
                FileHash = previewRes.FileHash,
                TotalRows = previewRes.TotalRows,
                ValidRowCount = previewRes.ValidRows.Count,
                ParsedRowsJson = CsvImportService.SerializeRows(previewRes.ValidRows),
                ErrorsJson = CsvImportService.SerializeErrors(previewRes.Errors),
                CreatedAt = now,
                ExpiresAt = now + Duration.FromHours(2),
            };
            db.ImportPreviews.Add(preview);
            await db.SaveChangesAsync(ct);

            return Results.Ok(new
            {
                previewId = preview.Id,
                totalRows = preview.TotalRows,
                validRowCount = preview.ValidRowCount,
                errorCount = previewRes.Errors.Count,
                errors = previewRes.Errors,
                expiresAt = preview.ExpiresAt.ToString(),
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("PreviewMemberCsvImport");

        endpoints.MapPost("/api/v1/imports/{id}/apply", async (
            string id,
            ApplyImportRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (!req.Confirm)
            {
                throw new DomainException(ProblemTypes.ValidationError, "Explicit confirmation (confirm: true) is required.", 422);
            }

            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branchId = session.BranchId!;
            var userId = session.UserId!;
            var idemKey = httpContext.Request.Headers["Idempotency-Key"].ToString();
            var now = clock.UtcNow;

            var replay = await IdempotencyService.BeginOrReplayAsync(db, branchId, userId, idemKey, "POST", $"/api/v1/imports/{id}/apply", req, now, ct);
            if (replay is not null)
            {
                await tx.CommitAsync(ct);
                return Results.Content(replay.BodyJson, "application/json", statusCode: replay.StatusCode);
            }

            var preview = await db.ImportPreviews.FirstOrDefaultAsync(p => p.Id == id && p.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Import preview not found.", 404);
            if (preview.ExpiresAt <= now) throw new DomainException("https://forge.invalid/problems/conflict", "Import preview expired.", 409);

            if (preview.AppliedAt.HasValue)
            {
                var prevPayload = new { createdCount = 0, skippedCount = preview.ValidRowCount, duplicateFile = true };
                await IdempotencyService.CompleteAsync(db, branchId, userId, idemKey, 200, prevPayload, ct);
                await tx.CommitAsync(ct);
                return Results.Ok(prevPayload);
            }

            var sameHashAlreadyApplied = await db.ImportPreviews.AnyAsync(p => p.BranchId == branchId && p.FileHash == preview.FileHash && p.AppliedAt != null, ct);
            if (sameHashAlreadyApplied)
            {
                preview.AppliedAt = now;
                var dupFilePayload = new { createdCount = 0, skippedCount = preview.ValidRowCount, duplicateFile = true };
                await db.SaveChangesAsync(ct);
                await IdempotencyService.CompleteAsync(db, branchId, userId, idemKey, 200, dupFilePayload, ct);
                await tx.CommitAsync(ct);
                return Results.Ok(dupFilePayload);
            }

            if (req.ExpectedValidRowCount != preview.ValidRowCount)
            {
                throw new DomainException(ProblemTypes.ValidationError, $"Expected valid row count mismatch ({preview.ValidRowCount}).", 422);
            }

            var rows = JsonSerializer.Deserialize<List<CsvImportRow>>(preview.ParsedRowsJson) ?? [];
            var createdCount = 0;
            var skippedCount = 0;

            foreach (var row in rows)
            {
                var dupPhone = row.NormalizedPhone is not null && await db.Members.AnyAsync(m => m.BranchId == branchId && m.Phone == row.NormalizedPhone, ct);
                var dupLegacy = row.LegacyReference is not null && await db.Members.AnyAsync(m => m.BranchId == branchId && m.LegacyReference == row.LegacyReference, ct);
                if (dupPhone || dupLegacy)
                {
                    skippedCount++;
                    continue;
                }

                var code = await RowLockHelper.NextMemberCodeAsync(db, branchId, ct);
                db.Members.Add(new Member
                {
                    Id = $"mem_{Guid.NewGuid():N}",
                    BranchId = branchId,
                    MemberCode = code,
                    FirstName = row.FirstName,
                    LastName = row.LastName,
                    Phone = row.NormalizedPhone,
                    Email = row.Email,
                    Notes = row.Notes,
                    LegacyReference = row.LegacyReference,
                    Status = "active",
                    Version = 1,
                    CreatedAt = now,
                });
                createdCount++;
            }

            preview.AppliedAt = now;
            AuditService.AddAuditEvent(db, now, userId, session.Role!, "import.members_applied", "import_preview", preview.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["createdCount"] = createdCount, ["skippedCount"] = skippedCount });

            var payload = new { createdCount, skippedCount, duplicateFile = false };
            await db.SaveChangesAsync(ct);
            await IdempotencyService.CompleteAsync(db, branchId, userId, idemKey, 200, payload, ct);
            await tx.CommitAsync(ct);

            return Results.Ok(payload);
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("ApplyMemberCsvImport");

        // Retention & Legal Holds (AC-116, AC-142)
        endpoints.MapGet("/api/v1/retention/due", async (
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var branch = await db.Branches.AsNoTracking().FirstAsync(b => b.Id == branchId, ct);
            var today = GymDay.FromUtcInstant(clock.UtcNow, branch.TimeZone);
            var due = await RetentionService.GetDueRetentionCandidatesAsync(db, branchId, today, ct);
            return Results.Ok(new
            {
                items = due.Select(d => new
                {
                    d.MemberId,
                    d.MemberCode,
                    d.DisplayName,
                    lastMembershipEndDate = d.LastMembershipEndDate?.ToString("yyyy-MM-dd", null),
                    d.AssessmentCount,
                    d.HasLegalHold,
                }),
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("ListRetentionDue");

        endpoints.MapPost("/api/v1/retention/legal-holds", async (
            CreateLegalHoldRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(req.MemberId) || string.IsNullOrWhiteSpace(req.Reason))
                throw new DomainException(ProblemTypes.ValidationError, "memberId and reason required.", 422);

            var branchId = session.BranchId!;
            var memExists = await db.Members.AnyAsync(m => m.Id == req.MemberId && m.BranchId == branchId, ct);
            if (!memExists) throw new DomainException("https://forge.invalid/problems/not-found", "Member not found.", 404);

            var hold = new LegalHold
            {
                Id = $"lh_{Guid.NewGuid():N}",
                BranchId = branchId,
                MemberId = req.MemberId,
                Reason = req.Reason.Trim(),
                Active = true,
                CreatedBy = session.UserId!,
                CreatedAt = clock.UtcNow,
            };
            db.LegalHolds.Add(hold);
            await db.SaveChangesAsync(ct);
            return Results.Created($"/api/v1/retention/due", new { hold.Id, hold.MemberId, hold.Active });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("CreateLegalHold");

        endpoints.MapPost("/api/v1/retention/confirm-delete", async (
            ConfirmRetentionDeleteRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (req.MemberIds is null || req.MemberIds.Count == 0)
            {
                throw new DomainException(ProblemTypes.ValidationError, "memberIds required.", 422);
            }

            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var wiped = await RetentionService.EraseMemberAssessmentsAsync(
                db,
                session.BranchId!,
                req.MemberIds,
                session.UserId!,
                session.Role!,
                clock.UtcNow,
                httpContext.TraceIdentifier,
                httpContext.Connection.RemoteIpAddress?.ToString(),
                ct);
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return Results.Ok(new { wipedAssessmentCount = wiped });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("ConfirmRetentionDelete");

        // Privacy temporary export download & TTL cleanup (AC-142)
        endpoints.MapPost("/api/v1/members/{id}/privacy-export", async (
            string id,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var mem = await db.Members.FirstOrDefaultAsync(m => m.Id == id && m.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Member not found.", 404);

            var exportDir = Path.Combine(Path.GetTempPath(), "forge-privacy-exports");
            Directory.CreateDirectory(exportDir);
            var rawToken = SessionTokenHelper.GenerateRawToken();
            var filePath = Path.Combine(exportDir, $"{mem.Id}-{Guid.NewGuid():N}.csv");

            var csv = CsvExportWriter.WriteRows(
                ["member_code", "first_name", "last_name", "phone", "email", "status"],
                [[mem.MemberCode, mem.FirstName, mem.LastName, mem.Phone, mem.Email, mem.Status]]);
            await File.WriteAllBytesAsync(filePath, csv, ct);

            var now = clock.UtcNow;
            var art = new ExportArtifact
            {
                Id = $"expf_{Guid.NewGuid():N}",
                BranchId = branchId,
                MemberId = mem.Id,
                TokenHash = SessionTokenHelper.HashToken(rawToken),
                FilePath = filePath,
                ContentType = "text/csv",
                CreatedAt = now,
                ExpiresAt = now + Duration.FromHours(1),
            };
            db.ExportArtifacts.Add(art);
            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "privacy.export_prepared", "member", mem.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);

            return Results.Created($"/api/v1/privacy-exports/{rawToken}", new { art.Id, token = rawToken, expiresAt = art.ExpiresAt.ToString() });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("CreatePrivacyExportArtifact");

        endpoints.MapGet("/api/v1/privacy-exports/{token}", async (
            string token,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var now = clock.UtcNow;
            await RetentionService.CleanupExpiredExportsAsync(db, now, ct);

            var hash = SessionTokenHelper.HashToken(token);
            var art = await db.ExportArtifacts.FirstOrDefaultAsync(e => e.TokenHash == hash && e.BranchId == session.BranchId, ct);
            if (art is null || art.DeletedAt.HasValue || art.ExpiresAt <= now || !File.Exists(art.FilePath))
            {
                throw new DomainException("https://forge.invalid/problems/not-found", "Export link expired or unavailable.", 404);
            }

            var bytes = await File.ReadAllBytesAsync(art.FilePath, ct);
            return Results.File(bytes, art.ContentType, $"forge-member-privacy-{art.MemberId}.csv");
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("DownloadPrivacyExportArtifact");

        // Reconciliation Incidents (AC-119)
        endpoints.MapGet("/api/v1/admin/reconciliation-incidents", async (
            ForgeDbContext db,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var items = await db.ReconciliationIncidents
                .Where(i => i.BranchId == branchId)
                .OrderByDescending(i => i.DetectedAt)
                .Select(i => new
                {
                    i.Id,
                    detectedAt = i.DetectedAt.ToString(),
                    i.Category,
                    i.EntityType,
                    i.EntityId,
                    i.DetailsJson,
                    i.Status,
                    i.ResolutionNote,
                })
                .ToListAsync(ct);

            return Results.Ok(new { items });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("ListReconciliationIncidents");

        endpoints.MapPost("/api/v1/admin/reconciliation-incidents/run", async (
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var created = await ReconciliationService.RunBranchReconciliationAsync(db, session.BranchId!, clock.UtcNow, ct);
            return Results.Ok(new { detectedCount = created });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("RunReconciliationCheck");

        endpoints.MapPost("/api/v1/admin/reconciliation-incidents/{id}/resolve", async (
            string id,
            ResolveIncidentRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(req.ResolutionNote))
                throw new DomainException(ProblemTypes.ValidationError, "resolutionNote required.", 422);

            var branchId = session.BranchId!;
            var inc = await db.ReconciliationIncidents.FirstOrDefaultAsync(i => i.Id == id && i.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Incident not found.", 404);
            inc.Status = "resolved";
            inc.ResolvedBy = session.UserId;
            inc.ResolvedAt = clock.UtcNow;
            inc.ResolutionNote = req.ResolutionNote.Trim();
            AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "reconciliation.incident_resolved", "reconciliation_incident", inc.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);
            return Results.Ok(new { inc.Id, inc.Status, inc.ResolutionNote });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("ResolveReconciliationIncident");

        return endpoints;
    }
}
