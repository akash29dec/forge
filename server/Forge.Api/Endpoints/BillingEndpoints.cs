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
using Forge.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using NodaTime.Text;

namespace Forge.Api.Endpoints;

public sealed record CreateInvoiceLineRequest(string Description, int Quantity, long UnitPriceMinor, string? PlanVersionId);

public sealed record CreateInvoiceRequest(string MemberId, string? DueDate, IReadOnlyList<CreateInvoiceLineRequest> Lines);

public sealed record VoidInvoiceRequest(string Reason);

public sealed record PaymentAllocationInput(string InvoiceId, long AmountMinor);

public sealed record CreatePaymentRequest(
    string MemberId,
    long AmountMinor,
    string Currency,
    string Method,
    string? ReceivedAt,
    string? ExternalReference,
    IReadOnlyList<PaymentAllocationInput>? Allocations);

public sealed record AllocatePaymentRequest(IReadOnlyList<PaymentAllocationInput> Allocations);

public sealed record RefundPaymentRequest(
    long AmountMinor,
    string Reason,
    IReadOnlyList<PaymentAllocationInput>? Deallocations);

public static class BillingEndpoints
{
    private static readonly HashSet<string> AllowedMethods = new(StringComparer.Ordinal)
    {
        "cash", "card_manual", "bank_transfer", "upi_manual", "other"
    };

    public static IEndpointRouteBuilder MapBillingEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/v1/invoices", async (
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateAllowedQueryParams(httpContext.Request, "status", "memberId", "from", "to", "cursor", "limit");
            var limit = ApiHelpers.ParseLimit(httpContext.Request);
            var branchId = session.BranchId!;

            var query = db.Invoices.Where(i => i.BranchId == branchId);
            if (httpContext.Request.Query.TryGetValue("status", out var status) && !string.IsNullOrWhiteSpace(status))
                query = query.Where(i => i.Status == status.ToString());
            if (httpContext.Request.Query.TryGetValue("memberId", out var memId) && !string.IsNullOrWhiteSpace(memId))
                query = query.Where(i => i.MemberId == memId.ToString());

            var invoices = await query.OrderByDescending(i => i.IssueDate).ThenByDescending(i => i.Id).Take(limit).ToListAsync(ct);
            var invIds = invoices.Select(i => i.Id).ToList();
            var allocSums = await db.PaymentAllocations
                .Where(a => invIds.Contains(a.InvoiceId))
                .GroupBy(a => a.InvoiceId)
                .Select(g => new { InvoiceId = g.Key, Net = g.Sum(x => x.AmountMinor) })
                .ToDictionaryAsync(x => x.InvoiceId, x => x.Net, ct);

            var items = invoices.Select(i =>
            {
                var alloc = allocSums.GetValueOrDefault(i.Id, 0);
                var outstanding = i.Status == "void" ? 0 : i.TotalMinor - alloc;
                return new
                {
                    i.Id,
                    i.Number,
                    i.MemberId,
                    issueDate = i.IssueDate.ToString("yyyy-MM-dd", null),
                    dueDate = i.DueDate.ToString("yyyy-MM-dd", null),
                    i.Status,
                    i.TotalMinor,
                    allocatedMinor = alloc,
                    outstandingMinor = outstanding,
                    i.Currency,
                    i.Version,
                };
            });

            return Results.Ok(new { items, nextCursor = (string?)null });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("ListInvoices");

        endpoints.MapPost("/api/v1/invoices", async (
            CreateInvoiceRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (req.Lines is null || req.Lines.Count == 0 || req.Lines.Any(l => l.Quantity <= 0 || l.UnitPriceMinor < 0 || string.IsNullOrWhiteSpace(l.Description)))
            {
                throw new DomainException(ProblemTypes.ValidationError, "Invoice requires at least one valid line item.", 422);
            }

            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branchId = session.BranchId!;
            var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
            var member = await RowLockHelper.LockMemberAsync(db, branchId, req.MemberId, ct);
            if (member.Status == "anonymized") throw new DomainException("https://forge.invalid/problems/conflict", "Cannot invoice an anonymized member.", 409);

            var today = GymDay.FromUtcInstant(clock.UtcNow, branch.TimeZone);
            var due = !string.IsNullOrWhiteSpace(req.DueDate) ? LocalDatePattern.Iso.Parse(req.DueDate).Value : today.PlusDays(7);
            var number = await RowLockHelper.NextInvoiceNumberAsync(db, branch, today, ct);

            var totalMinor = req.Lines.Sum(l => checked((long)l.Quantity * l.UnitPriceMinor));
            var invoice = new Invoice
            {
                Id = $"inv_{Guid.NewGuid():N}",
                BranchId = branchId,
                MemberId = member.Id,
                Number = number,
                IssueDate = today,
                DueDate = due,
                Status = "open",
                TotalMinor = totalMinor,
                Currency = branch.Currency,
                Version = 1,
                CreatedBy = session.UserId!,
                CreatedAt = clock.UtcNow,
            };
            db.Invoices.Add(invoice);

            foreach (var l in req.Lines)
            {
                db.InvoiceLines.Add(new InvoiceLine
                {
                    Id = $"il_{Guid.NewGuid():N}",
                    InvoiceId = invoice.Id,
                    Description = l.Description.Trim(),
                    Quantity = l.Quantity,
                    UnitPriceMinor = l.UnitPriceMinor,
                    AmountMinor = checked((long)l.Quantity * l.UnitPriceMinor),
                    PlanVersionId = l.PlanVersionId,
                });
            }

            AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "invoice.created", "invoice", invoice.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["number"] = invoice.Number });
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return Results.Created($"/api/v1/invoices/{invoice.Id}", new { invoice.Id, invoice.Number, invoice.TotalMinor, invoice.Currency, invoice.Status });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("CreateInvoice");

        endpoints.MapGet("/api/v1/invoices/{id}", async (
            string id,
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var current = (CurrentSessionContext)session;
            var branchId = current.BranchId!;

            var invoice = await db.Invoices.FirstOrDefaultAsync(i => i.Id == id && i.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Invoice not found.", 404);

            if (current.Role == RoleNames.Trainer)
            {
                throw new DomainException("https://forge.invalid/problems/forbidden", "Trainers cannot access invoices.", 403);
            }

            // AC-024: Member can only access own invoices
            if (current.Role == RoleNames.Member && invoice.MemberId != current.MemberId)
            {
                throw new DomainException("https://forge.invalid/problems/not-found", "Invoice not found.", 404);
            }

            var lines = await db.InvoiceLines.Where(l => l.InvoiceId == invoice.Id).ToListAsync(ct);
            var allocated = await db.PaymentAllocations.Where(a => a.InvoiceId == invoice.Id).SumAsync(a => (long?)a.AmountMinor, ct) ?? 0;
            var outstanding = invoice.Status == "void" ? 0 : invoice.TotalMinor - allocated;

            ApiHelpers.SetETag(httpContext.Response, invoice.Version);
            return Results.Ok(new
            {
                invoice.Id,
                invoice.Number,
                invoice.MemberId,
                issueDate = invoice.IssueDate.ToString("yyyy-MM-dd", null),
                dueDate = invoice.DueDate.ToString("yyyy-MM-dd", null),
                invoice.Status,
                invoice.TotalMinor,
                allocatedMinor = allocated,
                outstandingMinor = outstanding,
                invoice.Currency,
                invoice.VoidReason,
                invoice.Version,
                lines,
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.Authenticated)
        .WithName("GetInvoice");

        endpoints.MapPost("/api/v1/invoices/{id}/void", async (
            string id,
            VoidInvoiceRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(req.Reason))
            {
                throw new DomainException(ProblemTypes.ValidationError, "Void reason is required.", 422);
            }

            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branchId = session.BranchId!;
            var locked = await RowLockHelper.LockInvoicesOrderedAsync(db, branchId, [id], ct);
            var invoice = locked[0];

            var netAllocated = await db.PaymentAllocations.Where(a => a.InvoiceId == invoice.Id).SumAsync(a => (long?)a.AmountMinor, ct) ?? 0;
            if (netAllocated != 0)
            {
                throw new DomainException("https://forge.invalid/problems/invoice-has-allocations", "Cannot void an invoice with positive net allocations.", 409);
            }

            if (invoice.Status == "void")
            {
                throw new DomainException("https://forge.invalid/problems/conflict", "Invoice is already void.", 409);
            }

            invoice.Status = "void";
            invoice.VoidReason = req.Reason.Trim();
            invoice.VoidedBy = session.UserId;
            invoice.VoidedAt = clock.UtcNow;
            invoice.Version += 1;

            AuditService.AddAuditEvent(db, clock.UtcNow, session.UserId, session.Role!, "invoice.voided", "invoice", invoice.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["number"] = invoice.Number });
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return Results.Ok(new { invoice.Id, invoice.Number, invoice.Status, invoice.VoidReason });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOrManager)
        .WithName("VoidInvoice");

        endpoints.MapGet("/api/v1/payments", async (
            ForgeDbContext db,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ValidateAllowedQueryParams(httpContext.Request, "memberId", "from", "to", "cursor", "limit");
            var limit = ApiHelpers.ParseLimit(httpContext.Request);
            var branchId = session.BranchId!;

            var query = db.Payments.Where(p => p.BranchId == branchId);
            if (httpContext.Request.Query.TryGetValue("memberId", out var memId) && !string.IsNullOrWhiteSpace(memId))
                query = query.Where(p => p.MemberId == memId.ToString());

            var payments = await query.OrderByDescending(p => p.ReceivedAt).Take(limit).ToListAsync(ct);
            var payIds = payments.Select(p => p.Id).ToList();
            var allocSums = await db.PaymentAllocations.Where(a => payIds.Contains(a.PaymentId)).GroupBy(a => a.PaymentId).Select(g => new { g.Key, Sum = g.Sum(x => x.AmountMinor) }).ToDictionaryAsync(x => x.Key, x => x.Sum, ct);
            var refSums = await db.Refunds.Where(r => payIds.Contains(r.PaymentId)).GroupBy(r => r.PaymentId).Select(g => new { g.Key, Sum = g.Sum(x => x.AmountMinor) }).ToDictionaryAsync(x => x.Key, x => x.Sum, ct);

            var items = payments.Select(p =>
            {
                var netAlloc = allocSums.GetValueOrDefault(p.Id, 0);
                var refunded = refSums.GetValueOrDefault(p.Id, 0);
                return new
                {
                    p.Id,
                    p.MemberId,
                    p.AmountMinor,
                    netAllocatedMinor = netAlloc,
                    refundedMinor = refunded,
                    unallocatedMinor = p.AmountMinor - netAlloc - refunded,
                    p.Currency,
                    p.Method,
                    receivedAt = p.ReceivedAt.ToString(),
                    p.ExternalReference,
                    disclaimer = "Recorded manually. Not verified by a bank or payment provider.",
                };
            });

            return Results.Ok(new { items, nextCursor = (string?)null });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("ListPayments");

        endpoints.MapGet("/api/v1/payments/{id}", async (
            string id,
            ForgeDbContext db,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var p = await db.Payments.FirstOrDefaultAsync(x => x.Id == id && x.BranchId == branchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Payment not found.", 404);

            var allocs = await db.PaymentAllocations.Where(a => a.PaymentId == p.Id).OrderBy(a => a.CreatedAt).ToListAsync(ct);
            var refunds = await db.Refunds.Where(r => r.PaymentId == p.Id).OrderBy(r => r.CreatedAt).ToListAsync(ct);
            var netAlloc = allocs.Sum(a => a.AmountMinor);
            var refunded = refunds.Sum(r => r.AmountMinor);

            return Results.Ok(new
            {
                p.Id,
                p.MemberId,
                p.AmountMinor,
                netAllocatedMinor = netAlloc,
                refundedMinor = refunded,
                unallocatedMinor = p.AmountMinor - netAlloc - refunded,
                p.Currency,
                p.Method,
                receivedAt = p.ReceivedAt.ToString(),
                p.ExternalReference,
                allocations = allocs.Select(a => new { a.Id, a.InvoiceId, a.AmountMinor, a.RefundId, a.Reason }),
                refunds = refunds.Select(r => new { r.Id, r.AmountMinor, r.Reason, createdAt = r.CreatedAt.ToString() }),
                disclaimer = "Recorded manually. Not verified by a bank or payment provider.",
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("GetPayment");

        endpoints.MapPost("/api/v1/payments", async (
            CreatePaymentRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (req.AmountMinor <= 0 || !AllowedMethods.Contains(req.Method) || string.IsNullOrWhiteSpace(req.Currency) || req.Currency.Trim().Length != 3)
            {
                throw new DomainException(ProblemTypes.ValidationError, "Valid positive amountMinor, currency, and method are required.", 422);
            }

            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branchId = session.BranchId!;
            var userId = session.UserId!;
            var idemKey = httpContext.Request.Headers["Idempotency-Key"].ToString();
            var now = clock.UtcNow;

            var replay = await IdempotencyService.BeginOrReplayAsync(db, branchId, userId, idemKey, "POST", "/api/v1/payments", req, now, ct);
            if (replay is not null)
            {
                await tx.CommitAsync(ct);
                return Results.Content(replay.BodyJson, "application/json", statusCode: replay.StatusCode);
            }

            var member = await RowLockHelper.LockMemberAsync(db, branchId, req.MemberId, ct);
            if (member.Status == "anonymized") throw new DomainException("https://forge.invalid/problems/conflict", "Cannot record payment for anonymized member.", 409);

            var currency = req.Currency.Trim().ToUpperInvariant();
            var receivedAt = !string.IsNullOrWhiteSpace(req.ReceivedAt) ? InstantPattern.ExtendedIso.Parse(req.ReceivedAt).Value : now;
            var payment = new Payment
            {
                Id = $"pay_{Guid.NewGuid():N}",
                BranchId = branchId,
                MemberId = member.Id,
                AmountMinor = req.AmountMinor,
                Currency = currency,
                Method = req.Method,
                ReceivedAt = receivedAt,
                ExternalReference = string.IsNullOrWhiteSpace(req.ExternalReference) ? null : req.ExternalReference.Trim(),
                RecordedBy = userId,
                CreatedAt = now,
            };
            db.Payments.Add(payment);

            // Lock candidate member invoices in deterministic ID order
            var openInvoiceIds = await db.Invoices
                .Where(i => i.BranchId == branchId && i.MemberId == member.Id && i.Status != "void" && i.Status != "paid")
                .Select(i => i.Id)
                .ToListAsync(ct);

            var targetInvoiceIds = req.Allocations is { Count: > 0 }
                ? req.Allocations.Select(a => a.InvoiceId).Concat(openInvoiceIds).Distinct().ToList()
                : openInvoiceIds;

            var lockedInvoices = await RowLockHelper.LockInvoicesOrderedAsync(db, branchId, targetInvoiceIds, ct);
            var invoiceMap = lockedInvoices.ToDictionary(i => i.Id);

            long remaining = req.AmountMinor;
            var createdAllocs = new List<PaymentAllocation>();

            if (req.Allocations is { Count: > 0 })
            {
                var batchedByInvoice = new Dictionary<string, long>();
                foreach (var a in req.Allocations)
                {
                    if (a.AmountMinor <= 0) throw new DomainException(ProblemTypes.ValidationError, "Allocation amount must be positive.", 422);
                    var inv = invoiceMap.GetValueOrDefault(a.InvoiceId) ?? throw new DomainException("https://forge.invalid/problems/not-found", "Invoice not found.", 404);
                    if (inv.MemberId != member.Id || inv.Status == "void" || inv.Currency != currency)
                    {
                        throw new DomainException(ProblemTypes.ValidationError, "Allocation invoice must belong to same member, currency, and not be void.", 422);
                    }
                    var existingAlloc = await db.PaymentAllocations.Where(pa => pa.InvoiceId == inv.Id).SumAsync(pa => (long?)pa.AmountMinor, ct) ?? 0;
                    var priorBatch = batchedByInvoice.GetValueOrDefault(inv.Id);
                    var outstanding = inv.TotalMinor - existingAlloc - priorBatch;
                    if (a.AmountMinor > outstanding || a.AmountMinor > remaining)
                    {
                        throw new DomainException(ProblemTypes.ValidationError, "Allocation exceeds invoice outstanding balance or remaining payment.", 422);
                    }
                    batchedByInvoice[inv.Id] = priorBatch + a.AmountMinor;
                    remaining -= a.AmountMinor;
                    var paRow = new PaymentAllocation
                    {
                        Id = $"al_{Guid.NewGuid():N}",
                        BranchId = branchId,
                        PaymentId = payment.Id,
                        InvoiceId = inv.Id,
                        AmountMinor = a.AmountMinor,
                        CreatedBy = userId,
                        CreatedAt = now,
                    };
                    createdAllocs.Add(paRow);
                    db.PaymentAllocations.Add(paRow);
                }
            }
            else
            {
                // Default: oldest-due open invoices first (FR-PAY-01, AC-085)
                foreach (var inv in lockedInvoices.Where(i => i.Currency == currency).OrderBy(i => i.DueDate).ThenBy(i => i.Id))
                {
                    if (remaining <= 0) break;
                    var existingAlloc = await db.PaymentAllocations.Where(pa => pa.InvoiceId == inv.Id).SumAsync(pa => (long?)pa.AmountMinor, ct) ?? 0;
                    var outstanding = inv.TotalMinor - existingAlloc;
                    if (outstanding <= 0) continue;

                    var apply = Math.Min(remaining, outstanding);
                    remaining -= apply;
                    var paRow = new PaymentAllocation
                    {
                        Id = $"al_{Guid.NewGuid():N}",
                        BranchId = branchId,
                        PaymentId = payment.Id,
                        InvoiceId = inv.Id,
                        AmountMinor = apply,
                        CreatedBy = userId,
                        CreatedAt = now,
                    };
                    createdAllocs.Add(paRow);
                    db.PaymentAllocations.Add(paRow);
                }
            }

            await db.SaveChangesAsync(ct);

            // Recalculate invoice statuses inside tx
            foreach (var inv in lockedInvoices)
            {
                if (inv.Status == "void") continue;
                var net = await db.PaymentAllocations.Where(pa => pa.InvoiceId == inv.Id).SumAsync(pa => (long?)pa.AmountMinor, ct) ?? 0;
                inv.Status = net <= 0 ? "open" : net >= inv.TotalMinor ? "paid" : "partially_paid";
            }

            AuditService.AddAuditEvent(db, now, userId, session.Role!, "payment.recorded", "payment", payment.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["amountMinor"] = payment.AmountMinor, ["currency"] = payment.Currency });

            var payload = new
            {
                payment = new
                {
                    payment.Id,
                    payment.MemberId,
                    payment.AmountMinor,
                    netAllocatedMinor = payment.AmountMinor - remaining,
                    unallocatedMinor = remaining,
                    payment.Currency,
                    payment.Method,
                },
                allocations = createdAllocs.Select(a => new { a.Id, a.InvoiceId, a.AmountMinor }),
            };

            await db.SaveChangesAsync(ct);
            await IdempotencyService.CompleteAsync(db, branchId, userId, idemKey, 201, payload, ct);
            await tx.CommitAsync(ct);

            return Results.Created($"/api/v1/payments/{payment.Id}", payload);
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("RecordPayment");

        // Guardrail G-03: Allocate existing unallocated payment credit to invoices
        endpoints.MapPost("/api/v1/payments/{id}/allocate", async (
            string id,
            AllocatePaymentRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (req.Allocations is null || req.Allocations.Count == 0 || req.Allocations.Any(a => a.AmountMinor <= 0))
            {
                throw new DomainException(ProblemTypes.ValidationError, "At least one positive allocation is required.", 422);
            }

            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branchId = session.BranchId!;
            var userId = session.UserId!;
            var idemKey = httpContext.Request.Headers["Idempotency-Key"].ToString();
            var now = clock.UtcNow;

            var replay = await IdempotencyService.BeginOrReplayAsync(db, branchId, userId, idemKey, "POST", $"/api/v1/payments/{id}/allocate", req, now, ct);
            if (replay is not null)
            {
                await tx.CommitAsync(ct);
                return Results.Content(replay.BodyJson, "application/json", statusCode: replay.StatusCode);
            }

            var payment = await RowLockHelper.LockPaymentAsync(db, branchId, id, ct);
            var lockedInvoices = await RowLockHelper.LockInvoicesOrderedAsync(db, branchId, req.Allocations.Select(a => a.InvoiceId), ct);
            var invoiceMap = lockedInvoices.ToDictionary(i => i.Id);

            var currentNetAlloc = await db.PaymentAllocations.Where(a => a.PaymentId == payment.Id).SumAsync(a => (long?)a.AmountMinor, ct) ?? 0;
            var currentRefunded = await db.Refunds.Where(r => r.PaymentId == payment.Id).SumAsync(r => (long?)r.AmountMinor, ct) ?? 0;
            var unallocated = payment.AmountMinor - currentNetAlloc - currentRefunded;

            var totalRequested = req.Allocations.Sum(a => a.AmountMinor);
            if (totalRequested > unallocated)
            {
                throw new DomainException("https://forge.invalid/problems/insufficient-unallocated", "Requested allocation exceeds unallocated payment credit.", 409);
            }

            var batchedByInvoice = new Dictionary<string, long>();
            foreach (var a in req.Allocations)
            {
                var inv = invoiceMap[a.InvoiceId];
                if (inv.MemberId != payment.MemberId || inv.Status == "void" || inv.Currency != payment.Currency)
                {
                    throw new DomainException(ProblemTypes.ValidationError, "Invoice must belong to same member, same currency, and not be void.", 422);
                }
                var invNet = await db.PaymentAllocations.Where(pa => pa.InvoiceId == inv.Id).SumAsync(pa => (long?)pa.AmountMinor, ct) ?? 0;
                var priorBatch = batchedByInvoice.GetValueOrDefault(inv.Id);
                if (a.AmountMinor > inv.TotalMinor - invNet - priorBatch)
                {
                    throw new DomainException("https://forge.invalid/problems/over-allocation", "Allocation exceeds invoice outstanding balance.", 409);
                }
                batchedByInvoice[inv.Id] = priorBatch + a.AmountMinor;

                db.PaymentAllocations.Add(new PaymentAllocation
                {
                    Id = $"al_{Guid.NewGuid():N}",
                    BranchId = branchId,
                    PaymentId = payment.Id,
                    InvoiceId = inv.Id,
                    AmountMinor = a.AmountMinor,
                    CreatedBy = userId,
                    CreatedAt = now,
                });
            }

            await db.SaveChangesAsync(ct);

            foreach (var inv in lockedInvoices)
            {
                var net = await db.PaymentAllocations.Where(pa => pa.InvoiceId == inv.Id).SumAsync(pa => (long?)pa.AmountMinor, ct) ?? 0;
                inv.Status = net <= 0 ? "open" : net >= inv.TotalMinor ? "paid" : "partially_paid";
            }

            var responsePayload = new { paymentId = payment.Id, unallocatedMinor = unallocated - totalRequested };
            await db.SaveChangesAsync(ct);
            await IdempotencyService.CompleteAsync(db, branchId, userId, idemKey, 200, responsePayload, ct);
            await tx.CommitAsync(ct);
            return Results.Ok(responsePayload);
        })
        .RequireAuthorization(AuthorizationPolicyNames.FrontDeskStaff)
        .WithName("AllocatePayment");

        endpoints.MapPost("/api/v1/payments/{id}/refunds", async (
            string id,
            RefundPaymentRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(req.Reason))
            {
                throw new DomainException(ProblemTypes.ValidationError, "Refund reason is required.", 422);
            }

            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var branchId = session.BranchId!;
            var userId = session.UserId!;
            var idemKey = httpContext.Request.Headers["Idempotency-Key"].ToString();
            var now = clock.UtcNow;

            var replay = await IdempotencyService.BeginOrReplayAsync(db, branchId, userId, idemKey, "POST", $"/api/v1/payments/{id}/refunds", req, now, ct);
            if (replay is not null)
            {
                await tx.CommitAsync(ct);
                return Results.Content(replay.BodyJson, "application/json", statusCode: replay.StatusCode);
            }

            // Deterministic lock order: Payment -> Invoices ordered by PK
            var payment = await RowLockHelper.LockPaymentAsync(db, branchId, id, ct);
            var deallocs = req.Deallocations ?? [];
            var lockedInvoices = await RowLockHelper.LockInvoicesOrderedAsync(db, branchId, deallocs.Select(d => d.InvoiceId), ct);

            var paymentAllocs = await db.PaymentAllocations.Where(a => a.PaymentId == payment.Id).ToListAsync(ct);
            var alreadyRefunded = await db.Refunds.Where(r => r.PaymentId == payment.Id).SumAsync(r => (long?)r.AmountMinor, ct) ?? 0;
            var netAllocTotal = paymentAllocs.Sum(a => a.AmountMinor);
            var unallocated = payment.AmountMinor - netAllocTotal - alreadyRefunded;

            var netByInvoice = paymentAllocs
                .GroupBy(a => a.InvoiceId)
                .ToDictionary(g => g.Key, g => g.Sum(x => x.AmountMinor));

            MembershipLifecycle.ValidateRefundDeallocations(
                payment.AmountMinor,
                alreadyRefunded,
                unallocated,
                req.AmountMinor,
                netByInvoice,
                deallocs.Select(d => (d.InvoiceId, d.AmountMinor)).ToList());

            var refund = new Refund
            {
                Id = $"ref_{Guid.NewGuid():N}",
                BranchId = branchId,
                PaymentId = payment.Id,
                AmountMinor = req.AmountMinor,
                Reason = req.Reason.Trim(),
                ApprovedBy = userId,
                CreatedBy = userId,
                CreatedAt = now,
            };
            db.Refunds.Add(refund);

            var negRows = new List<PaymentAllocation>();
            foreach (var d in deallocs)
            {
                var neg = new PaymentAllocation
                {
                    Id = $"al_{Guid.NewGuid():N}",
                    BranchId = branchId,
                    PaymentId = payment.Id,
                    InvoiceId = d.InvoiceId,
                    AmountMinor = -d.AmountMinor,
                    RefundId = refund.Id,
                    Reason = req.Reason.Trim(),
                    CreatedBy = userId,
                    CreatedAt = now,
                };
                negRows.Add(neg);
                db.PaymentAllocations.Add(neg);
            }

            await db.SaveChangesAsync(ct);

            foreach (var inv in lockedInvoices)
            {
                if (inv.Status == "void") continue;
                var net = await db.PaymentAllocations.Where(a => a.InvoiceId == inv.Id).SumAsync(a => (long?)a.AmountMinor, ct) ?? 0;
                inv.Status = net <= 0 ? "open" : net >= inv.TotalMinor ? "paid" : "partially_paid";
            }

            var newRefunded = alreadyRefunded + refund.AmountMinor;
            var newNetAlloc = netAllocTotal - deallocs.Sum(d => d.AmountMinor);
            var newUnallocated = payment.AmountMinor - newNetAlloc - newRefunded;

            AuditService.AddAuditEvent(db, now, userId, session.Role!, "payment.refunded", "refund", refund.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString(), new Dictionary<string, object?> { ["paymentId"] = payment.Id, ["amountMinor"] = refund.AmountMinor });

            var payload = new
            {
                refund = new { refund.Id, refund.PaymentId, refund.AmountMinor, refund.Reason },
                negativeAllocations = negRows.Select(n => new { n.Id, n.InvoiceId, n.AmountMinor }),
                remainingRefundableMinor = payment.AmountMinor - newRefunded,
                unallocatedMinor = newUnallocated,
            };

            await db.SaveChangesAsync(ct);
            await IdempotencyService.CompleteAsync(db, branchId, userId, idemKey, 201, payload, ct);
            await tx.CommitAsync(ct);

            return Results.Created($"/api/v1/payments/{payment.Id}", payload);
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("CreateRefund");

        return endpoints;
    }
}
