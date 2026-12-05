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
using Forge.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;

namespace Forge.Api.Endpoints;

public static class PortalEndpoints
{
    public static IEndpointRouteBuilder MapPortalEndpoints(this IEndpointRouteBuilder endpoints)
    {
        // AC-103: Read-only self-service portal for signed-in Member
        endpoints.MapGet("/api/v1/portal/member", async (
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var current = (CurrentSessionContext)session;
            if (current.Role != RoleNames.Member || string.IsNullOrEmpty(current.MemberId))
            {
                throw new DomainException("https://forge.invalid/problems/forbidden", "Member portal requires a Member account.", 403);
            }

            var branchId = current.BranchId!;
            var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
            var today = GymDay.FromUtcInstant(clock.UtcNow, branch.TimeZone);
            var mem = await db.Members.FirstOrDefaultAsync(m => m.Id == current.MemberId && m.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Member not found.", 404);

            var memberships = await db.Memberships.Where(m => m.BranchId == branchId && m.MemberId == mem.Id).OrderByDescending(m => m.StartDate).ToListAsync(ct);
            var accessStatus = MembershipLifecycle.DeriveMemberAccessStatus(mem.Status, memberships, today);
            var invoices = await db.Invoices.Where(i => i.BranchId == branchId && i.MemberId == mem.Id && i.Status != "void").OrderByDescending(i => i.IssueDate).ToListAsync(ct);
            var invIds = invoices.Select(i => i.Id).ToList();
            var allocs = await db.PaymentAllocations.Where(a => invIds.Contains(a.InvoiceId)).GroupBy(a => a.InvoiceId).Select(g => new { InvoiceId = g.Key, Net = g.Sum(x => x.AmountMinor) }).ToDictionaryAsync(x => x.InvoiceId, x => x.Net, ct);

            var attendance = await db.Attendances.Where(a => a.BranchId == branchId && a.MemberId == mem.Id).OrderByDescending(a => a.CheckedInAt).Take(10).Select(a => new { a.Id, gymDay = a.GymDay.ToString("yyyy-MM-dd", null), a.Source }).ToListAsync(ct);
            var bookings = await (
                from b in db.Bookings
                join c in db.Classes on b.ClassId equals c.Id
                where b.BranchId == branchId && b.MemberId == mem.Id && (b.Status == "booked" || b.Status == "waitlisted") && c.StartsAt >= clock.UtcNow
                orderby c.StartsAt
                select new { b.Id, b.ClassId, className = c.Name, startsAt = c.StartsAt.ToString(), b.Status, c.DeliveryMode, c.MeetingUrl, c.Location }
            ).ToListAsync(ct);

            var announcements = await db.Announcements
                .Where(a => a.BranchId == branchId && a.Audience == "members" && a.PublishAt <= clock.UtcNow && (a.ExpiresAt == null || a.ExpiresAt > clock.UtcNow))
                .Select(a => new { a.Id, a.Title, a.Body })
                .ToListAsync(ct);

            return Results.Ok(new
            {
                member = new { mem.Id, mem.MemberCode, mem.FirstName, mem.LastName, mem.Phone, mem.Email, accessStatus, currency = branch.Currency },
                memberships = memberships.Select(m => new { m.Id, startDate = m.StartDate.ToString("yyyy-MM-dd", null), endDate = m.EndDate.ToString("yyyy-MM-dd", null), m.Status }),
                invoices = invoices.Select(i => new { i.Id, i.Number, i.Status, i.TotalMinor, outstandingMinor = i.TotalMinor - allocs.GetValueOrDefault(i.Id, 0), i.Currency }),
                recentAttendance = attendance,
                upcomingBookings = bookings,
                announcements,
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.PortalUser)
        .WithName("GetMemberPortal");

        endpoints.MapGet("/api/v1/portal/member/export", async (
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var current = (CurrentSessionContext)session;
            if (current.Role != RoleNames.Member || string.IsNullOrEmpty(current.MemberId))
            {
                throw new DomainException("https://forge.invalid/problems/forbidden", "Member portal export requires a Member account.", 403);
            }

            var branchId = current.BranchId!;
            var mem = await db.Members.FirstOrDefaultAsync(m => m.Id == current.MemberId && m.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Member not found.", 404);

            AuditService.AddAuditEvent(db, clock.UtcNow, current.UserId, current.Role!, "portal.member_exported", "member", mem.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);

            var csv = CsvExportWriter.WriteRows(
                ["member_code", "first_name", "last_name", "phone", "email", "status"],
                [[mem.MemberCode, mem.FirstName, mem.LastName, mem.Phone, mem.Email, mem.Status]]);
            return Results.File(csv, "text/csv", $"forge-my-data-{mem.MemberCode}.csv");
        })
        .RequireAuthorization(AuthorizationPolicyNames.PortalUser)
        .WithName("ExportOwnMemberPortalData");

        endpoints.MapPost("/api/v1/portal/member/deletion-request", async (
            DeletionRequestCreate req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var current = (CurrentSessionContext)session;
            if (current.Role != RoleNames.Member || string.IsNullOrEmpty(current.MemberId))
            {
                throw new DomainException("https://forge.invalid/problems/forbidden", "Member deletion request requires a Member account.", 403);
            }
            if (string.IsNullOrWhiteSpace(req.Reason))
            {
                throw new DomainException(ProblemTypes.ValidationError, "Reason is required.", 422);
            }

            var dsr = new DeletionRequest
            {
                Id = $"dsr_{Guid.NewGuid():N}",
                BranchId = current.BranchId!,
                MemberId = current.MemberId,
                RequestedByUserId = current.UserId!,
                Status = "pending",
                Reason = req.Reason.Trim(),
                CreatedAt = clock.UtcNow,
            };
            db.DeletionRequests.Add(dsr);
            AuditService.AddAuditEvent(db, clock.UtcNow, current.UserId, current.Role!, "member.deletion_requested", "member", current.MemberId, current.BranchId!, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);

            return Results.Created($"/api/v1/portal/member", new { dsr.Id, dsr.Status });
        })
        .RequireAuthorization(AuthorizationPolicyNames.PortalUser)
        .WithName("RequestOwnDeletion");

        // AC-104: Read-only Trainer portal summary (assigned members + own classes + assigned maintenance + trainer announcements)
        endpoints.MapGet("/api/v1/portal/trainer", async (
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var current = (CurrentSessionContext)session;
            if (current.Role != RoleNames.Trainer || string.IsNullOrEmpty(current.TrainerId))
            {
                throw new DomainException("https://forge.invalid/problems/forbidden", "Trainer portal requires a Trainer account.", 403);
            }

            var branchId = current.BranchId!;
            var now = clock.UtcNow;

            var assignedMembers = await (
                from m in db.Members
                join ta in db.TrainerAssignments on m.Id equals ta.MemberId
                where m.BranchId == branchId && m.Status != "anonymized" && ta.TrainerId == current.TrainerId && ta.AssignedTo == null
                select new { m.Id, m.MemberCode, displayName = $"{m.FirstName} {m.LastName}" }
            ).ToListAsync(ct);

            var classes = await db.Classes
                .Where(c => c.BranchId == branchId && c.TrainerId == current.TrainerId && c.StartsAt >= now)
                .OrderBy(c => c.StartsAt)
                .Select(c => new { c.Id, c.Name, startsAt = c.StartsAt.ToString(), endsAt = c.EndsAt.ToString(), c.Capacity, c.DeliveryMode, c.MeetingUrl, c.Location, c.Status })
                .ToListAsync(ct);

            var tasks = await db.MaintenanceTasks
                .Where(t => t.BranchId == branchId && t.AssigneeUserId == current.UserId && t.Status != "done")
                .Select(t => new { t.Id, t.Description, dueOn = t.DueOn.ToString("yyyy-MM-dd", null), t.Status, t.Version })
                .ToListAsync(ct);

            var announcements = await db.Announcements
                .Where(a => a.BranchId == branchId && (a.Audience == "trainers" || a.Audience == "all_staff") && a.PublishAt <= now && (a.ExpiresAt == null || a.ExpiresAt > now))
                .Select(a => new { a.Id, a.Title, a.Body, a.Audience })
                .ToListAsync(ct);

            return Results.Ok(new
            {
                trainerId = current.TrainerId,
                assignedMembers,
                upcomingClasses = classes,
                maintenanceTasks = tasks,
                announcements,
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.PortalUser)
        .WithName("GetTrainerPortal");

        return endpoints;
    }
}
