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
using NodaTime;
using NodaTime.Text;

namespace Forge.Api.Endpoints;

public sealed record CheckInRequest(string MemberId, string Source = "desk");

public sealed record OverrideCheckInRequest(string MemberId, string Reason);

public sealed record CreateClassRequest(
    string Name,
    string? TrainerId,
    string StartsAt,
    string EndsAt,
    int Capacity,
    string DeliveryMode = "in_person",
    string? MeetingUrl = null,
    string? Location = null);

public sealed record PatchClassRequest(
    string? Name,
    string? TrainerId,
    string? StartsAt,
    string? EndsAt,
    int? Capacity,
    string? DeliveryMode = null,
    string? MeetingUrl = null,
    string? Location = null);

public sealed record CreateBookingRequest(string ClassId, string MemberId);

public static class AttendanceAndClassesEndpoints
{
    public static IEndpointRouteBuilder MapAttendanceAndClassesEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapPost("/api/v1/check-ins", async (
            CheckInRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (req.Source != "desk")
            {
                throw new DomainException(ProblemTypes.ValidationError, "Standard check-in source must be 'desk'.", 422);
            }

            return await ExecuteCheckInAsync(db, clock, session, httpContext, req.MemberId, isOverride: false, overrideReason: null, ct);
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("CheckIn");

        endpoints.MapPost("/api/v1/check-ins/overrides", async (
            OverrideCheckInRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(req.Reason))
            {
                throw new DomainException(ProblemTypes.ValidationError, "Override reason is required.", 422);
            }

            return await ExecuteCheckInAsync(db, clock, session, httpContext, req.MemberId, isOverride: true, req.Reason.Trim(), ct);
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("OverrideCheckIn");

        endpoints.MapGet("/api/v1/attendance", async (
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateAllowedQueryParams(httpContext.Request, "from", "to", "source", "memberId", "cursor", "limit");
            var limit = ApiHelpers.ParseLimit(httpContext.Request);
            var branchId = session.BranchId!;

            var query = db.Attendances.Where(a => a.BranchId == branchId);
            if (httpContext.Request.Query.TryGetValue("from", out var fromRaw) && LocalDatePattern.Iso.Parse(fromRaw.ToString()) is { Success: true } fromParsed)
                query = query.Where(a => a.GymDay >= fromParsed.Value);
            if (httpContext.Request.Query.TryGetValue("to", out var toRaw) && LocalDatePattern.Iso.Parse(toRaw.ToString()) is { Success: true } toParsed)
                query = query.Where(a => a.GymDay <= toParsed.Value);
            if (httpContext.Request.Query.TryGetValue("source", out var src) && !string.IsNullOrWhiteSpace(src))
                query = query.Where(a => a.Source == src.ToString());
            if (httpContext.Request.Query.TryGetValue("memberId", out var memId) && !string.IsNullOrWhiteSpace(memId))
                query = query.Where(a => a.MemberId == memId.ToString());

            var items = await query
                .OrderByDescending(a => a.CheckedInAt)
                .Take(limit)
                .Select(a => new
                {
                    a.Id,
                    a.MemberId,
                    checkedInAt = a.CheckedInAt.ToString(),
                    gymDay = a.GymDay.ToString("yyyy-MM-dd", null),
                    a.Source,
                    a.OverrideReason,
                })
                .ToListAsync(ct);

            return Results.Ok(new { items, nextCursor = (string?)null });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("ListAttendance");

        endpoints.MapGet("/api/v1/classes", async (
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateAllowedQueryParams(httpContext.Request, "from", "to", "trainerId", "cursor", "limit");
            var limit = ApiHelpers.ParseLimit(httpContext.Request);
            var current = (CurrentSessionContext)session;
            var branchId = current.BranchId!;

            var query = db.Classes.Where(c => c.BranchId == branchId);
            if (current.Role == RoleNames.Trainer && !string.IsNullOrEmpty(current.TrainerId))
            {
                query = query.Where(c => c.TrainerId == current.TrainerId);
            }
            if (httpContext.Request.Query.TryGetValue("trainerId", out var tr) && !string.IsNullOrWhiteSpace(tr))
            {
                query = query.Where(c => c.TrainerId == tr.ToString());
            }

            var classes = await query.OrderBy(c => c.StartsAt).Take(limit).ToListAsync(ct);
            var classIds = classes.Select(c => c.Id).ToList();
            var counts = await db.Bookings
                .Where(b => classIds.Contains(b.ClassId) && (b.Status == "booked" || b.Status == "waitlisted"))
                .GroupBy(b => new { b.ClassId, b.Status })
                .Select(g => new { g.Key.ClassId, g.Key.Status, Count = g.Count() })
                .ToListAsync(ct);

            var items = classes.Select(c => new
            {
                c.Id,
                c.Name,
                c.TrainerId,
                startsAt = c.StartsAt.ToString(),
                endsAt = c.EndsAt.ToString(),
                c.Capacity,
                c.DeliveryMode,
                c.MeetingUrl,
                c.Location,
                c.Status,
                c.Version,
                bookedCount = counts.FirstOrDefault(x => x.ClassId == c.Id && x.Status == "booked")?.Count ?? 0,
                waitlistCount = counts.FirstOrDefault(x => x.ClassId == c.Id && x.Status == "waitlisted")?.Count ?? 0,
            });

            return Results.Ok(new { items, nextCursor = (string?)null });
        })
        .RequireAuthorization(AuthorizationPolicyNames.Authenticated)
        .WithName("ListClasses");

        endpoints.MapGet("/api/v1/classes/{id}", async (
            string id,
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var cls = await db.Classes.FirstOrDefaultAsync(c => c.Id == id && c.BranchId == session.BranchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Class not found.", 404);

            ApiHelpers.SetETag(httpContext.Response, cls.Version);
            return Results.Ok(new
            {
                cls.Id,
                cls.Name,
                cls.TrainerId,
                startsAt = cls.StartsAt.ToString(),
                endsAt = cls.EndsAt.ToString(),
                cls.Capacity,
                cls.DeliveryMode,
                cls.MeetingUrl,
                cls.Location,
                cls.Status,
                cls.Version,
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.Authenticated)
        .WithName("GetClass");

        endpoints.MapPost("/api/v1/classes", async (
            CreateClassRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(req.Name) || req.Capacity <= 0)
            {
                throw new DomainException(ProblemTypes.ValidationError, "Valid class name and positive capacity required.", 422);
            }

            var (deliveryMode, normalizedMeetingUrl, normalizedLocation) =
                NormalizeAndValidateClassDelivery(req.DeliveryMode, req.MeetingUrl, req.Location);

            var s = InstantPattern.ExtendedIso.Parse(req.StartsAt);
            var e = InstantPattern.ExtendedIso.Parse(req.EndsAt);
            if (!s.Success || !e.Success || e.Value <= s.Value)
            {
                throw new DomainException(ProblemTypes.ValidationError, "Valid startsAt and endsAt (endsAt > startsAt) required.", 422);
            }

            var branchId = session.BranchId!;
            if (!string.IsNullOrWhiteSpace(req.TrainerId))
            {
                var trExists = await db.Trainers.AnyAsync(t => t.Id == req.TrainerId && t.BranchId == branchId, ct);
                if (!trExists) throw new DomainException("https://forge.invalid/problems/not-found", "Trainer not found.", 404);
            }

            var cls = new GymClass
            {
                Id = $"cls_{Guid.NewGuid():N}",
                BranchId = branchId,
                Name = req.Name.Trim(),
                TrainerId = string.IsNullOrWhiteSpace(req.TrainerId) ? null : req.TrainerId,
                StartsAt = s.Value,
                EndsAt = e.Value,
                Capacity = req.Capacity,
                DeliveryMode = deliveryMode,
                MeetingUrl = normalizedMeetingUrl,
                Location = normalizedLocation,
                Status = "scheduled",
                Version = 1,
                CreatedBy = session.UserId!,
                CreatedAt = clock.UtcNow,
            };
            db.Classes.Add(cls);
            await db.SaveChangesAsync(ct);

            ApiHelpers.SetETag(httpContext.Response, cls.Version);
            return Results.Created($"/api/v1/classes/{cls.Id}", new
            {
                cls.Id,
                cls.Name,
                cls.TrainerId,
                startsAt = cls.StartsAt.ToString(),
                endsAt = cls.EndsAt.ToString(),
                cls.Capacity,
                cls.DeliveryMode,
                cls.MeetingUrl,
                cls.Location,
                cls.Status,
                cls.Version,
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("CreateClass");

        endpoints.MapPatch("/api/v1/classes/{id}", async (
            string id,
            PatchClassRequest req,
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var cls = await db.Classes.FirstOrDefaultAsync(c => c.Id == id && c.BranchId == session.BranchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Class not found.", 404);

            ApiHelpers.RequireIfMatch(httpContext.Request, cls.Version);
            if (!string.IsNullOrWhiteSpace(req.Name)) cls.Name = req.Name.Trim();
            if (req.Capacity.HasValue)
            {
                if (req.Capacity.Value <= 0) throw new DomainException(ProblemTypes.ValidationError, "Capacity must be positive.", 422);
                cls.Capacity = req.Capacity.Value;
            }
            if (req.DeliveryMode is not null || req.MeetingUrl is not null || req.Location is not null)
            {
                var nextMode = req.DeliveryMode ?? cls.DeliveryMode;
                var nextUrl = req.MeetingUrl ?? cls.MeetingUrl;
                var nextLoc = req.Location ?? cls.Location;
                var (deliveryMode, normalizedUrl, normalizedLoc) =
                    NormalizeAndValidateClassDelivery(nextMode, nextUrl, nextLoc);
                cls.DeliveryMode = deliveryMode;
                cls.MeetingUrl = normalizedUrl;
                cls.Location = normalizedLoc;
            }
            cls.Version += 1;
            await db.SaveChangesAsync(ct);
            ApiHelpers.SetETag(httpContext.Response, cls.Version);
            return Results.Ok(new
            {
                cls.Id,
                cls.Name,
                cls.Capacity,
                cls.DeliveryMode,
                cls.MeetingUrl,
                cls.Location,
                cls.Version,
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("UpdateClass");

        endpoints.MapPost("/api/v1/classes/{id}/cancel", async (
            string id,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branchId = session.BranchId!;
            var now = clock.UtcNow;
            var cls = await RowLockHelper.LockClassAsync(db, branchId, id, ct);

            cls.Status = "cancelled";
            cls.Version += 1;

            var activeBookings = await db.Bookings
                .Where(b => b.ClassId == cls.Id && (b.Status == "booked" || b.Status == "waitlisted"))
                .ToListAsync(ct);

            var affectedMembers = new List<string>();
            foreach (var bk in activeBookings)
            {
                bk.Status = "cancelled";
                bk.CancelledAt = now;
                affectedMembers.Add(bk.MemberId);
                AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "booking.cancelled_by_class", "booking", bk.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            }

            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "class.cancelled", "class", cls.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return Results.Ok(new { cls.Id, cls.Status, affectedMemberIds = affectedMembers.Distinct().ToList() });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("CancelClass");

        endpoints.MapGet("/api/v1/classes/{id}/bookings", async (
            string id,
            ForgeDbContext db,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var current = (CurrentSessionContext)session;
            var branchId = current.BranchId!;
            if (!await db.Classes.AnyAsync(c => c.Id == id && c.BranchId == branchId, ct))
            {
                throw new DomainException("https://forge.invalid/problems/not-found", "Class not found.", 404);
            }

            var query = db.Bookings.Where(b => b.ClassId == id && b.BranchId == branchId);
            if (current.Role == RoleNames.Member)
            {
                query = query.Where(b => b.MemberId == current.MemberId);
            }

            var items = await query.OrderBy(b => b.WaitlistSeq ?? 0).ThenBy(b => b.CreatedAt).ToListAsync(ct);
            return Results.Ok(new { items });
        })
        .RequireAuthorization(AuthorizationPolicyNames.Authenticated)
        .WithName("ListClassBookings");

        endpoints.MapPost("/api/v1/bookings", async (
            CreateBookingRequest req,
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

            var replay = await IdempotencyService.BeginOrReplayAsync(db, branchId, userId, idemKey, "POST", "/api/v1/bookings", req, now, ct);
            if (replay is not null)
            {
                await tx.CommitAsync(ct);
                return Results.Content(replay.BodyJson, "application/json", statusCode: replay.StatusCode);
            }

            var member = await RowLockHelper.LockMemberAsync(db, branchId, req.MemberId, ct);
            if (member.Status == "anonymized") throw new DomainException("https://forge.invalid/problems/conflict", "Anonymized members cannot book.", 409);

            var cls = await RowLockHelper.LockClassAsync(db, branchId, req.ClassId, ct);
            if (cls.Status != "scheduled") throw new DomainException("https://forge.invalid/problems/conflict", "Class is cancelled.", 409);

            var branch = await db.Branches.AsNoTracking().FirstAsync(b => b.Id == branchId, ct);
            var today = GymDay.FromUtcInstant(now, branch.TimeZone);
            var classDay = GymDay.FromUtcInstant(cls.StartsAt, branch.TimeZone);
            var msList = await MembershipLifecycleService.ReconcileMemberThroughTodayAsync(db, branchId, branch.TimeZone, member.Id, today, now, ct);

            // D-11: up to 14 days ahead
            if (Period.DaysBetween(today, classDay) > 14 || classDay < today)
            {
                throw new DomainException(ProblemTypes.ValidationError, "Class booking is outside the allowed 14-day window.", 422);
            }

            // AC-010: idempotent return of existing active/waitlisted booking
            var existing = await db.Bookings.AsNoTracking().FirstOrDefaultAsync(
                b => b.ClassId == cls.Id && b.MemberId == member.Id && (b.Status == "booked" || b.Status == "waitlisted"),
                ct);
            if (existing is not null)
            {
                var existingPayload = new { existing.Id, existing.ClassId, existing.MemberId, existing.Status, waitlistPosition = existing.WaitlistSeq };
                await IdempotencyService.CompleteAsync(db, branchId, userId, idemKey, 200, existingPayload, ct);
                await tx.CommitAsync(ct);
                return Results.Ok(existingPayload);
            }

            var hasEligibleMembership = msList.Any(
                m => (m.Status == "active" || m.Status == "scheduled") &&
                     m.StartDate <= classDay &&
                     m.EndDate >= classDay &&
                     (!m.CancelEffectiveDate.HasValue || m.CancelEffectiveDate.Value > classDay));

            if (!hasEligibleMembership)
            {
                await db.SaveChangesAsync(ct);
                await tx.CommitAsync(ct);
                throw new DomainException(ProblemTypes.ValidationError, "Member does not hold an active/scheduled membership covering the class date.", 422);
            }

            var bookedCount = await db.Bookings.CountAsync(b => b.ClassId == cls.Id && b.Status == "booked", ct);
            int? waitlistSeq = null;
            var status = "booked";
            if (bookedCount >= cls.Capacity)
            {
                status = "waitlisted";
                var maxSeq = await db.Bookings
                    .Where(b => b.ClassId == cls.Id && b.WaitlistSeq != null)
                    .MaxAsync(b => (int?)b.WaitlistSeq, ct) ?? 0;
                waitlistSeq = maxSeq + 1;
            }

            var booking = new Booking
            {
                Id = $"bkg_{Guid.NewGuid():N}",
                BranchId = branchId,
                ClassId = cls.Id,
                MemberId = member.Id,
                Status = status,
                WaitlistSeq = waitlistSeq,
                CreatedBy = userId,
                CreatedAt = now,
            };
            db.Bookings.Add(booking);
            AuditService.AddAuditEvent(db, now, userId, session.Role!, "booking.created", "booking", booking.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["status"] = booking.Status });

            var payload = new { booking.Id, booking.ClassId, booking.MemberId, booking.Status, waitlistPosition = booking.WaitlistSeq };
            await db.SaveChangesAsync(ct);
            await IdempotencyService.CompleteAsync(db, branchId, userId, idemKey, 201, payload, ct);
            await tx.CommitAsync(ct);

            return Results.Created($"/api/v1/classes/{cls.Id}/bookings", payload);
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("CreateBooking");

        endpoints.MapPost("/api/v1/bookings/{id}/cancel", async (
            string id,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branchId = session.BranchId!;
            var now = clock.UtcNow;

            var booking = await db.Bookings.FirstOrDefaultAsync(b => b.Id == id && b.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Booking not found.", 404);

            var cls = await RowLockHelper.LockClassAsync(db, branchId, booking.ClassId, ct);
            if (booking.Status is "cancelled" or "skipped")
            {
                throw new DomainException("https://forge.invalid/problems/conflict", "Booking is already closed.", 409);
            }

            var wasBooked = booking.Status == "booked";
            var lateCancel = (cls.StartsAt - now) < Duration.FromHours(2);
            booking.Status = "cancelled";
            booking.LateCancel = lateCancel;
            booking.CancelledAt = now;
            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "booking.cancelled", "booking", booking.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["lateCancel"] = lateCancel });

            string? promotedBookingId = null;
            if (wasBooked)
            {
                var bookedCount = await db.Bookings.CountAsync(b => b.ClassId == cls.Id && b.Status == "booked" && b.Id != booking.Id, ct);
                if (bookedCount < cls.Capacity)
                {
                    var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
                    var classDay = GymDay.FromUtcInstant(cls.StartsAt, branch.TimeZone);
                    var today = GymDay.FromUtcInstant(now, branch.TimeZone);

                    var waitlisted = await db.Bookings
                        .Where(b => b.ClassId == cls.Id && b.Status == "waitlisted")
                        .OrderBy(b => b.WaitlistSeq)
                        .ToListAsync(ct);

                    foreach (var cand in waitlisted)
                    {
                        var mem = await db.Members.FirstOrDefaultAsync(m => m.Id == cand.MemberId, ct);
                        await MembershipLifecycleService.ReconcileMemberThroughTodayAsync(db, branchId, branch.TimeZone, cand.MemberId, today, now, ct);

                        var eligible = mem is not null &&
                                       mem.Status != "anonymized" &&
                                       await db.Memberships.AnyAsync(m =>
                                           m.BranchId == branchId &&
                                           m.MemberId == cand.MemberId &&
                                           (m.Status == "active" || m.Status == "scheduled") &&
                                           m.StartDate <= classDay &&
                                           m.EndDate >= classDay &&
                                           (!m.CancelEffectiveDate.HasValue || m.CancelEffectiveDate.Value > classDay), ct) &&
                                       !await db.Bookings.AnyAsync(b => b.ClassId == cls.Id && b.MemberId == cand.MemberId && b.Status == "booked", ct);

                        if (!eligible)
                        {
                            cand.Status = "skipped";
                            cand.SkipReason = mem?.Status == "anonymized" ? "Member anonymized" : "No eligible membership covering class date";
                            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "booking.waitlist_skipped", "booking", cand.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
                            continue;
                        }

                        cand.Status = "booked";
                        cand.WaitlistSeq = null;
                        promotedBookingId = cand.Id;
                        AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "booking.waitlist_promoted", "booking", cand.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
                        break;
                    }
                }
            }

            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return Results.Ok(new { booking.Id, booking.Status, booking.LateCancel, promotedBookingId });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("CancelBooking");

        return endpoints;
    }

    private static (string DeliveryMode, string? MeetingUrl, string? Location) NormalizeAndValidateClassDelivery(
        string? rawMode,
        string? rawMeetingUrl,
        string? rawLocation)
    {
        var mode = string.IsNullOrWhiteSpace(rawMode) ? "in_person" : rawMode.Trim().ToLowerInvariant();
        if (mode is not ("in_person" or "google_meet" or "zoom" or "hybrid"))
        {
            throw new DomainException(
                ProblemTypes.ValidationError,
                "deliveryMode must be one of: in_person, google_meet, zoom, hybrid.",
                422);
        }

        var location = string.IsNullOrWhiteSpace(rawLocation) ? null : rawLocation.Trim();
        if (location is not null && location.Length > 200)
        {
            throw new DomainException(ProblemTypes.ValidationError, "Location must be 200 characters or fewer.", 422);
        }

        var urlRaw = string.IsNullOrWhiteSpace(rawMeetingUrl) ? null : rawMeetingUrl.Trim();
        if (mode == "in_person")
        {
            return (mode, null, location);
        }

        if (urlRaw is null || urlRaw.Length > 500 || !Uri.TryCreate(urlRaw, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps)
        {
            throw new DomainException(
                ProblemTypes.ValidationError,
                "A valid https:// Google Meet or Zoom meetingUrl is required for online and hybrid classes.",
                422);
        }

        var host = uri.Host.ToLowerInvariant();
        if (mode == "google_meet" && host != "meet.google.com" && !host.EndsWith(".meet.google.com", StringComparison.Ordinal))
        {
            throw new DomainException(
                ProblemTypes.ValidationError,
                "Google Meet classes require a https://meet.google.com/... meeting URL.",
                422);
        }

        if (mode == "zoom" && host != "zoom.us" && !host.EndsWith(".zoom.us", StringComparison.Ordinal) && host != "zoom.com" && !host.EndsWith(".zoom.com", StringComparison.Ordinal))
        {
            throw new DomainException(
                ProblemTypes.ValidationError,
                "Zoom classes require a https://zoom.us/... or https://*.zoom.us/... meeting URL.",
                422);
        }

        return (mode, uri.ToString(), location);
    }

    private static async Task<IResult> ExecuteCheckInAsync(
        ForgeDbContext db,
        IAppClock clock,
        ICurrentSessionContext session,
        HttpContext httpContext,
        string memberId,
        bool isOverride,
        string? overrideReason,
        CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var branchId = session.BranchId!;
        var now = clock.UtcNow;
        var branch = await db.Branches.AsNoTracking().FirstAsync(b => b.Id == branchId, ct);
        var today = GymDay.FromUtcInstant(now, branch.TimeZone);

        var member = await RowLockHelper.LockMemberAsync(db, branchId, memberId, ct);
        if (member.Status == "anonymized")
        {
            throw new DomainException("https://forge.invalid/problems/conflict", "Anonymized members cannot check in.", 409);
        }

        // Section 10.7 #7: command-side lifecycle catch-up before access check (AC-134)
        var msList = await MembershipLifecycleService.ReconcileMemberThroughTodayAsync(db, branchId, branch.TimeZone, member.Id, today, now, ct);
        var hasActiveMs = msList.Any(m => m.Status == "active" && m.StartDate <= today && m.EndDate >= today);

        // D-08: 60-minute duplicate check-in window + open invoice balance in 1 SQL round-trip
        var cutoff = now - Duration.FromMinutes(60);
        Instant? duplicateCheckedInAt = null;
        long outstandingMinor = 0;

        var conn = db.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open)
            await conn.OpenAsync(ct);

        await using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                SELECT
                    (SELECT checked_in_at FROM attendance WHERE branch_id = @b AND member_id = @m AND checked_in_at >= @cutoff ORDER BY checked_in_at DESC LIMIT 1),
                    COALESCE((
                        SELECT SUM(i.total_minor - COALESCE((SELECT SUM(a.amount_minor) FROM payment_allocations a WHERE a.invoice_id = i.id), 0))::bigint
                        FROM invoices i
                        WHERE i.branch_id = @b AND i.member_id = @m AND i.status IN ('open', 'partially_paid')
                    ), 0);
                """;
            var pB = cmd.CreateParameter(); pB.ParameterName = "b"; pB.Value = branchId; cmd.Parameters.Add(pB);
            var pM = cmd.CreateParameter(); pM.ParameterName = "m"; pM.Value = member.Id; cmd.Parameters.Add(pM);
            var pCut = cmd.CreateParameter(); pCut.ParameterName = "cutoff"; pCut.Value = cutoff; cmd.Parameters.Add(pCut);

            await using var reader = await cmd.ExecuteReaderAsync(ct);
            if (await reader.ReadAsync(ct))
            {
                if (!reader.IsDBNull(0))
                {
                    var dt = reader.GetFieldValue<Instant>(0);
                    duplicateCheckedInAt = dt;
                }
                outstandingMinor = reader.GetInt64(1);
            }
        }

        if (duplicateCheckedInAt is not null)
        {
            throw new DomainException("https://forge.invalid/problems/duplicate-checkin", $"Duplicate check-in rejected; prior check-in at {duplicateCheckedInAt.Value}.", 409);
        }

        if (!hasActiveMs && !isOverride)
        {
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            throw new DomainException("https://forge.invalid/problems/no-active-membership", "Member does not have an active membership covering today.", 403);
        }

        var att = new Attendance
        {
            Id = $"att_{Guid.NewGuid():N}",
            BranchId = branchId,
            MemberId = member.Id,
            CheckedInAt = now,
            GymDay = today,
            Source = isOverride ? "manual_override" : "desk",
            RecordedBy = session.UserId!,
            OverrideReason = overrideReason,
            CreatedAt = now,
        };
        db.Attendances.Add(att);

        if (isOverride)
        {
            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "attendance.manual_override", "attendance", att.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["memberId"] = member.Id });
        }

        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        return Results.Created($"/api/v1/attendance/{att.Id}", new
        {
            att.Id,
            att.MemberId,
            checkedInAt = att.CheckedInAt.ToString(),
            gymDay = att.GymDay.ToString("yyyy-MM-dd", null),
            att.Source,
            accessStatus = hasActiveMs ? "active" : "override",
            outstandingMinor,
            unpaidBalanceWarning = outstandingMinor > 0,
        });
    }
}
