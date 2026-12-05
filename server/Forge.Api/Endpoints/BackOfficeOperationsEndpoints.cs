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

public sealed record CreateExpenseRequest(string Category, long AmountMinor, string? ExpenseDate, string Supplier, string? Reference);

public sealed record VoidExpenseRequest(string Reason);

public sealed record CreateInventoryItemRequest(string Name, string Category, string Unit, int ReorderThreshold, string Supplier, long UnitCostMinor);

public sealed record InventoryMovementRequest(int Delta, string Reason, string? Note);

public sealed record CreateAssetRequest(string AssetTag, string Name, string? SerialNumber, string Location, string? PurchaseDate, string? WarrantyUntil);

public sealed record PatchAssetRequest(string? Name, string? Location, string? Status);

public sealed record CreateMaintenanceRequest(string AssetId, string Description, string DueOn, string? AssigneeUserId);

public sealed record PatchMaintenanceRequest(string? Status, string? AssigneeUserId);

public sealed record CreateAnnouncementRequest(string Title, string Body, string Audience, string PublishAt, string? ExpiresAt);

public sealed record PatchAnnouncementRequest(string? Title, string? Body, string? ExpiresAt);

public static class BackOfficeOperationsEndpoints
{
    public static IEndpointRouteBuilder MapBackOfficeOperationsEndpoints(this IEndpointRouteBuilder endpoints)
    {
        // Expenses (append-only; AC-093)
        endpoints.MapGet("/api/v1/expenses", async (
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateAllowedQueryParams(httpContext.Request, "from", "to", "category", "cursor", "limit");
            var limit = ApiHelpers.ParseLimit(httpContext.Request);
            var branchId = session.BranchId!;

            var query = db.Expenses.Where(e => e.BranchId == branchId);
            if (httpContext.Request.Query.TryGetValue("category", out var cat) && !string.IsNullOrWhiteSpace(cat))
                query = query.Where(e => e.Category == cat.ToString());
            if (httpContext.Request.Query.TryGetValue("from", out var fromRaw) && LocalDatePattern.Iso.Parse(fromRaw.ToString()) is { Success: true } f)
                query = query.Where(e => e.ExpenseDate >= f.Value);
            if (httpContext.Request.Query.TryGetValue("to", out var toRaw) && LocalDatePattern.Iso.Parse(toRaw.ToString()) is { Success: true } t)
                query = query.Where(e => e.ExpenseDate <= t.Value);

            var items = await query.OrderByDescending(e => e.ExpenseDate).ThenByDescending(e => e.CreatedAt).Take(limit).Select(e => new
            {
                e.Id,
                e.Category,
                e.AmountMinor,
                e.Currency,
                expenseDate = e.ExpenseDate.ToString("yyyy-MM-dd", null),
                e.Supplier,
                e.Reference,
                e.ReversesExpenseId,
                e.ReversalReason,
            }).ToListAsync(ct);

            return Results.Ok(new { items, netTotalMinor = items.Sum(x => x.AmountMinor), nextCursor = (string?)null });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("ListExpenses");

        endpoints.MapPost("/api/v1/expenses", async (
            CreateExpenseRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(req.Category) || string.IsNullOrWhiteSpace(req.Supplier) || req.AmountMinor <= 0)
            {
                throw new DomainException(ProblemTypes.ValidationError, "Category, supplier, and positive amountMinor are required.", 422);
            }

            var branchId = session.BranchId!;
            var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
            var now = clock.UtcNow;
            var date = !string.IsNullOrWhiteSpace(req.ExpenseDate) && LocalDatePattern.Iso.Parse(req.ExpenseDate) is { Success: true } p
                ? p.Value
                : GymDay.FromUtcInstant(now, branch.TimeZone);

            var exp = new Expense
            {
                Id = $"exp_{Guid.NewGuid():N}",
                BranchId = branchId,
                Category = req.Category.Trim(),
                AmountMinor = req.AmountMinor,
                Currency = branch.Currency,
                ExpenseDate = date,
                Supplier = req.Supplier.Trim(),
                Reference = string.IsNullOrWhiteSpace(req.Reference) ? null : req.Reference.Trim(),
                CreatedBy = session.UserId!,
                CreatedAt = now,
            };
            db.Expenses.Add(exp);
            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "expense.created", "expense", exp.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);

            return Results.Created($"/api/v1/expenses/{exp.Id}", new { exp.Id, exp.Category, exp.AmountMinor, exp.Currency, expenseDate = exp.ExpenseDate.ToString("yyyy-MM-dd", null) });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("CreateExpense");

        endpoints.MapPost("/api/v1/expenses/{id}/void", async (
            string id,
            VoidExpenseRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(req.Reason))
            {
                throw new DomainException(ProblemTypes.ValidationError, "Reversal reason is required.", 422);
            }

            var branchId = session.BranchId!;
            var orig = await db.Expenses.FirstOrDefaultAsync(e => e.Id == id && e.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Expense not found.", 404);
            if (orig.AmountMinor <= 0 || orig.ReversesExpenseId is not null)
            {
                throw new DomainException("https://forge.invalid/problems/conflict", "Only positive original expenses can be reversed.", 409);
            }

            var alreadyReversed = await db.Expenses.AnyAsync(e => e.ReversesExpenseId == orig.Id, ct);
            if (alreadyReversed)
            {
                throw new DomainException("https://forge.invalid/problems/conflict", "Expense is already reversed.", 409);
            }

            var now = clock.UtcNow;
            var rev = new Expense
            {
                Id = $"exp_{Guid.NewGuid():N}",
                BranchId = branchId,
                Category = orig.Category,
                AmountMinor = -orig.AmountMinor,
                Currency = orig.Currency,
                ExpenseDate = orig.ExpenseDate,
                Supplier = orig.Supplier,
                Reference = orig.Reference,
                ReversesExpenseId = orig.Id,
                ReversalReason = req.Reason.Trim(),
                CreatedBy = session.UserId!,
                CreatedAt = now,
            };
            db.Expenses.Add(rev);
            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "expense.reversed", "expense", rev.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["reversesExpenseId"] = orig.Id });
            await db.SaveChangesAsync(ct);

            return Results.Created($"/api/v1/expenses/{rev.Id}", new { rev.Id, rev.ReversesExpenseId, rev.AmountMinor, rev.ReversalReason });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("VoidExpense");

        // Inventory (append-only movements + row lock; AC-036, AC-037, AC-084)
        endpoints.MapGet("/api/v1/inventory", async (
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateAllowedQueryParams(httpContext.Request, "cursor", "limit");
            var branchId = session.BranchId!;
            var items = await db.InventoryItems.Where(i => i.BranchId == branchId).OrderBy(i => i.Name).ToListAsync(ct);
            var itemIds = items.Select(i => i.Id).ToList();
            var sums = await db.InventoryMovements
                .Where(m => itemIds.Contains(m.ItemId))
                .GroupBy(m => m.ItemId)
                .Select(g => new { ItemId = g.Key, Qty = g.Sum(x => x.Delta) })
                .ToDictionaryAsync(x => x.ItemId, x => x.Qty, ct);

            var result = items.Select(i =>
            {
                var qty = sums.GetValueOrDefault(i.Id, 0);
                var status = qty <= 0 ? "out" : qty <= i.ReorderThreshold ? "low" : "ok";
                return new { i.Id, i.Name, i.Category, i.Unit, i.ReorderThreshold, i.Supplier, i.UnitCostMinor, i.Currency, onHand = qty, status, i.Version };
            });

            return Results.Ok(new { items = result, nextCursor = (string?)null });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("ListInventory");

        endpoints.MapPost("/api/v1/inventory", async (
            CreateInventoryItemRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(req.Name) || req.ReorderThreshold < 0 || req.UnitCostMinor < 0)
            {
                throw new DomainException(ProblemTypes.ValidationError, "Valid name and non-negative thresholds/costs required.", 422);
            }

            var branchId = session.BranchId!;
            var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
            var item = new InventoryItem
            {
                Id = $"invt_{Guid.NewGuid():N}",
                BranchId = branchId,
                Name = req.Name.Trim(),
                Category = req.Category?.Trim() ?? "General",
                Unit = string.IsNullOrWhiteSpace(req.Unit) ? "pcs" : req.Unit.Trim(),
                ReorderThreshold = req.ReorderThreshold,
                Supplier = req.Supplier?.Trim() ?? string.Empty,
                UnitCostMinor = req.UnitCostMinor,
                Currency = branch.Currency,
                Version = 1,
                CreatedAt = clock.UtcNow,
            };
            db.InventoryItems.Add(item);
            AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "inventory_item.created", "inventory_item", item.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);

            return Results.Created($"/api/v1/inventory", new { item.Id, item.Name, onHand = 0, status = "out", item.Version });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("CreateInventoryItem");

        endpoints.MapPost("/api/v1/inventory/{id}/movements", async (
            string id,
            InventoryMovementRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (req.Delta == 0)
            {
                throw new DomainException(ProblemTypes.ValidationError, "delta cannot be zero.", 422);
            }

            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branchId = session.BranchId!;
            var item = await RowLockHelper.LockInventoryItemAsync(db, branchId, id, ct);

            var currentOnHand = await db.InventoryMovements.Where(m => m.ItemId == item.Id).SumAsync(m => (int?)m.Delta, ct) ?? 0;
            var nextOnHand = currentOnHand + req.Delta;
            if (nextOnHand < 0)
            {
                throw new DomainException("https://forge.invalid/problems/insufficient-stock", $"Insufficient stock ({currentOnHand} on hand).", 409);
            }

            var now = clock.UtcNow;
            var mov = new InventoryMovement
            {
                Id = $"imv_{Guid.NewGuid():N}",
                BranchId = branchId,
                ItemId = item.Id,
                Delta = req.Delta,
                Reason = string.IsNullOrWhiteSpace(req.Reason) ? "count_adjustment" : req.Reason.Trim(),
                Note = string.IsNullOrWhiteSpace(req.Note) ? null : req.Note.Trim(),
                CreatedBy = session.UserId!,
                CreatedAt = now,
            };
            db.InventoryMovements.Add(mov);
            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "inventory.movement", "inventory_item", item.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["delta"] = req.Delta, ["onHand"] = nextOnHand });
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            var status = nextOnHand <= 0 ? "out" : nextOnHand <= item.ReorderThreshold ? "low" : "ok";
            return Results.Created($"/api/v1/inventory", new { movementId = mov.Id, itemId = item.Id, onHand = nextOnHand, status });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("RecordInventoryMovement");

        // Assets & Maintenance (AC-038, AC-099, AC-100)
        endpoints.MapGet("/api/v1/assets", async (
            ForgeDbContext db,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var assets = await db.Assets.Where(a => a.BranchId == branchId).OrderBy(a => a.AssetTag).Select(a => new
            {
                a.Id,
                a.AssetTag,
                a.Name,
                a.SerialNumber,
                a.Location,
                a.Status,
                a.Version,
            }).ToListAsync(ct);
            return Results.Ok(new { items = assets, nextCursor = (string?)null });
        })
        .RequireAuthorization(AuthorizationPolicyNames.StaffAll)
        .WithName("ListAssets");

        endpoints.MapPost("/api/v1/assets", async (
            CreateAssetRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(req.AssetTag) || string.IsNullOrWhiteSpace(req.Name))
            {
                throw new DomainException(ProblemTypes.ValidationError, "assetTag and name are required.", 422);
            }

            var branchId = session.BranchId!;
            var tag = req.AssetTag.Trim();
            var dup = await db.Assets.AnyAsync(a => a.BranchId == branchId && a.AssetTag == tag, ct);
            if (dup) throw new DomainException("https://forge.invalid/problems/conflict", $"Duplicate assetTag '{tag}' in branch.", 409);

            var asset = new Asset
            {
                Id = $"ast_{Guid.NewGuid():N}",
                BranchId = branchId,
                AssetTag = tag,
                Name = req.Name.Trim(),
                SerialNumber = string.IsNullOrWhiteSpace(req.SerialNumber) ? null : req.SerialNumber.Trim(),
                Location = req.Location?.Trim() ?? string.Empty,
                Status = "in_service",
                Version = 1,
                CreatedAt = clock.UtcNow,
            };
            db.Assets.Add(asset);
            AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "asset.created", "asset", asset.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);

            ApiHelpers.SetETag(httpContext.Response, asset.Version);
            return Results.Created($"/api/v1/assets/{asset.Id}", new { asset.Id, asset.AssetTag, asset.Name, asset.Status, asset.Version });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("CreateAsset");

        endpoints.MapPatch("/api/v1/assets/{id}", async (
            string id,
            PatchAssetRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var asset = await db.Assets.FirstOrDefaultAsync(a => a.Id == id && a.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Asset not found.", 404);
            ApiHelpers.RequireIfMatch(httpContext.Request, asset.Version);

            if (req.Name is not null) asset.Name = req.Name.Trim();
            if (req.Location is not null) asset.Location = req.Location.Trim();
            if (req.Status is not null)
            {
                if (req.Status is not ("in_service" or "out_of_service" or "retired"))
                    throw new DomainException(ProblemTypes.ValidationError, "Invalid asset status.", 422);
                asset.Status = req.Status;
            }
            asset.Version += 1;
            AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "asset.updated", "asset", asset.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["status"] = asset.Status });
            await db.SaveChangesAsync(ct);
            ApiHelpers.SetETag(httpContext.Response, asset.Version);
            return Results.Ok(new { asset.Id, asset.AssetTag, asset.Name, asset.Location, asset.Status, asset.Version });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("UpdateAsset");

        endpoints.MapGet("/api/v1/maintenance", async (
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
            var today = GymDay.FromUtcInstant(clock.UtcNow, branch.TimeZone);
            var tasks = await db.MaintenanceTasks.Where(t => t.BranchId == branchId).OrderBy(t => t.DueOn).ToListAsync(ct);

            var items = tasks.Select(t => new
            {
                t.Id,
                t.AssetId,
                t.Description,
                dueOn = t.DueOn.ToString("yyyy-MM-dd", null),
                t.Status,
                t.AssigneeUserId,
                overdue = t.Status != "done" && t.DueOn < today,
                t.Version,
            });
            return Results.Ok(new { items, nextCursor = (string?)null });
        })
        .RequireAuthorization(AuthorizationPolicyNames.StaffAll)
        .WithName("ListMaintenanceTasks");

        endpoints.MapPost("/api/v1/maintenance", async (
            CreateMaintenanceRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(req.AssetId) || string.IsNullOrWhiteSpace(req.Description))
            {
                throw new DomainException(ProblemTypes.ValidationError, "assetId and description are required.", 422);
            }
            var due = LocalDatePattern.Iso.Parse(req.DueOn);
            if (!due.Success) throw new DomainException(ProblemTypes.ValidationError, "Invalid dueOn date.", 422);

            var branchId = session.BranchId!;
            var assetExists = await db.Assets.AnyAsync(a => a.Id == req.AssetId && a.BranchId == branchId, ct);
            if (!assetExists) throw new DomainException("https://forge.invalid/problems/not-found", "Asset not found.", 404);

            var task = new MaintenanceTask
            {
                Id = $"mnt_{Guid.NewGuid():N}",
                BranchId = branchId,
                AssetId = req.AssetId,
                Description = req.Description.Trim(),
                DueOn = due.Value,
                Status = "open",
                AssigneeUserId = req.AssigneeUserId,
                Version = 1,
                CreatedBy = session.UserId!,
                CreatedAt = clock.UtcNow,
            };
            db.MaintenanceTasks.Add(task);
            await db.SaveChangesAsync(ct);

            ApiHelpers.SetETag(httpContext.Response, task.Version);
            return Results.Created($"/api/v1/maintenance", new { task.Id, task.AssetId, task.Description, dueOn = task.DueOn.ToString("yyyy-MM-dd", null), task.Status, task.Version });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("CreateMaintenanceTask");

        endpoints.MapPatch("/api/v1/maintenance/{id}", async (
            string id,
            PatchMaintenanceRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var task = await db.MaintenanceTasks.FirstOrDefaultAsync(t => t.Id == id && t.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Maintenance task not found.", 404);
            ApiHelpers.RequireIfMatch(httpContext.Request, task.Version);

            if (session.Role == RoleNames.Trainer && task.AssigneeUserId != session.UserId)
            {
                throw new DomainException("https://forge.invalid/problems/forbidden", "Trainers may only update tasks assigned to them.", 403);
            }

            if (req.Status is not null)
            {
                if (req.Status is not ("open" or "in_progress" or "done"))
                    throw new DomainException(ProblemTypes.ValidationError, "Invalid maintenance status.", 422);
                task.Status = req.Status;
                task.CompletedAt = req.Status == "done" ? clock.UtcNow : null;
            }
            if (req.AssigneeUserId is not null && session.Role is RoleNames.Owner or RoleNames.Manager)
            {
                task.AssigneeUserId = string.IsNullOrWhiteSpace(req.AssigneeUserId) ? null : req.AssigneeUserId;
            }

            task.Version += 1;
            AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "maintenance.updated", "maintenance_task", task.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["status"] = task.Status });
            await db.SaveChangesAsync(ct);
            ApiHelpers.SetETag(httpContext.Response, task.Version);
            return Results.Ok(new { task.Id, task.Status, task.AssigneeUserId, task.Version });
        })
        .RequireAuthorization(AuthorizationPolicyNames.StaffAll)
        .WithName("UpdateMaintenanceTask");

        // Announcements (AC-101)
        endpoints.MapGet("/api/v1/announcements", async (
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var now = clock.UtcNow;
            var all = await db.Announcements.Where(a => a.BranchId == branchId).OrderByDescending(a => a.PublishAt).ToListAsync(ct);

            var visible = all.Where(a =>
            {
                if (session.Role is RoleNames.Owner or RoleNames.Manager) return true;
                if (a.PublishAt > now) return false;
                if (a.ExpiresAt.HasValue && a.ExpiresAt.Value <= now) return false;
                return a.Audience switch
                {
                    "all_staff" => session.Role != RoleNames.Member,
                    "trainers" => session.Role == RoleNames.Trainer,
                    "members" => session.Role == RoleNames.Member || session.Role != RoleNames.Member,
                    _ => false,
                };
            });

            return Results.Ok(new
            {
                items = visible.Select(a => new
                {
                    a.Id,
                    a.Title,
                    a.Body,
                    a.Audience,
                    publishAt = a.PublishAt.ToString(),
                    expiresAt = a.ExpiresAt?.ToString(),
                    a.Version,
                }),
                nextCursor = (string?)null,
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.Authenticated)
        .WithName("ListAnnouncements");

        endpoints.MapPost("/api/v1/announcements", async (
            CreateAnnouncementRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(req.Title) || string.IsNullOrWhiteSpace(req.Body) || req.Audience is not ("all_staff" or "trainers" or "members"))
            {
                throw new DomainException(ProblemTypes.ValidationError, "Valid title, body, and audience required.", 422);
            }

            var p = InstantPattern.ExtendedIso.Parse(req.PublishAt);
            if (!p.Success) throw new DomainException(ProblemTypes.ValidationError, "Invalid publishAt instant.", 422);
            var exp = !string.IsNullOrWhiteSpace(req.ExpiresAt) && InstantPattern.ExtendedIso.Parse(req.ExpiresAt) is { Success: true } e
                ? e.Value
                : (NodaTime.Instant?)null;

            var branchId = session.BranchId!;
            var ann = new Announcement
            {
                Id = $"ann_{Guid.NewGuid():N}",
                BranchId = branchId,
                Title = req.Title.Trim(),
                Body = req.Body.Trim(),
                Audience = req.Audience,
                PublishAt = p.Value,
                ExpiresAt = exp,
                Version = 1,
                CreatedBy = session.UserId!,
                CreatedAt = clock.UtcNow,
            };
            db.Announcements.Add(ann);
            await db.SaveChangesAsync(ct);
            ApiHelpers.SetETag(httpContext.Response, ann.Version);
            return Results.Created($"/api/v1/announcements", new { ann.Id, ann.Title, ann.Audience, publishAt = ann.PublishAt.ToString(), ann.Version });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("CreateAnnouncement");

        endpoints.MapPatch("/api/v1/announcements/{id}", async (
            string id,
            PatchAnnouncementRequest req,
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var ann = await db.Announcements.FirstOrDefaultAsync(a => a.Id == id && a.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Announcement not found.", 404);
            ApiHelpers.RequireIfMatch(httpContext.Request, ann.Version);

            if (req.Title is not null) ann.Title = req.Title.Trim();
            if (req.Body is not null) ann.Body = req.Body.Trim();
            if (req.ExpiresAt is not null && InstantPattern.ExtendedIso.Parse(req.ExpiresAt) is { Success: true } ex)
                ann.ExpiresAt = ex.Value;
            ann.Version += 1;
            await db.SaveChangesAsync(ct);
            ApiHelpers.SetETag(httpContext.Response, ann.Version);
            return Results.Ok(new { ann.Id, ann.Title, ann.Version });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("UpdateAnnouncement");

        return endpoints;
    }
}
