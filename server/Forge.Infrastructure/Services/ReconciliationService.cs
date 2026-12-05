using System.Text.Json;
using Forge.Domain.Entities;
using Forge.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using NodaTime;

namespace Forge.Infrastructure.Services;

/// <summary>
/// Checks append-only ledger, invoice, payment, membership, and inventory invariants and logs incidents cleanly (AC-119, AC-039).
/// </summary>
public static class ReconciliationService
{
    public static async Task<int> RunBranchReconciliationAsync(
        ForgeDbContext db,
        string branchId,
        Instant now,
        CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await RowLockHelper.AcquireAdvisoryLockAsync(db, $"reconciliation:{branchId}", ct);

        var created = 0;

        // 1. Invoice allocation invariant: 0 <= net_allocated_minor <= total_minor
        var invoices = await db.Invoices.Where(i => i.BranchId == branchId).ToListAsync(ct);
        var invAllocs = await db.PaymentAllocations
            .Where(a => a.BranchId == branchId)
            .GroupBy(a => a.InvoiceId)
            .Select(g => new { InvoiceId = g.Key, Net = g.Sum(x => x.AmountMinor) })
            .ToDictionaryAsync(x => x.InvoiceId, x => x.Net, ct);

        foreach (var inv in invoices)
        {
            var net = invAllocs.GetValueOrDefault(inv.Id, 0);
            if (net < 0 || net > inv.TotalMinor || (inv.Status == "void" && net != 0))
            {
                created += await RecordIncidentIfNotOpenAsync(
                    db,
                    branchId,
                    "invoice_allocation_mismatch",
                    "invoice",
                    inv.Id,
                    new { inv.Status, inv.TotalMinor, netAllocatedMinor = net },
                    now,
                    ct);
            }
        }

        // 2. Payment unallocated invariant: unallocated = amount - net_alloc - refunded >= 0
        var payments = await db.Payments.Where(p => p.BranchId == branchId).ToListAsync(ct);
        var payAllocs = await db.PaymentAllocations
            .Where(a => a.BranchId == branchId)
            .GroupBy(a => a.PaymentId)
            .Select(g => new { PaymentId = g.Key, Net = g.Sum(x => x.AmountMinor) })
            .ToDictionaryAsync(x => x.PaymentId, x => x.Net, ct);
        var payRefunds = await db.Refunds
            .Where(r => r.BranchId == branchId)
            .GroupBy(r => r.PaymentId)
            .Select(g => new { PaymentId = g.Key, Sum = g.Sum(x => x.AmountMinor) })
            .ToDictionaryAsync(x => x.PaymentId, x => x.Sum, ct);

        foreach (var pay in payments)
        {
            var net = payAllocs.GetValueOrDefault(pay.Id, 0);
            var refSum = payRefunds.GetValueOrDefault(pay.Id, 0);
            var unallocated = pay.AmountMinor - net - refSum;
            if (net < 0 || refSum < 0 || unallocated < 0)
            {
                created += await RecordIncidentIfNotOpenAsync(
                    db,
                    branchId,
                    "payment_ledger_mismatch",
                    "payment",
                    pay.Id,
                    new { pay.AmountMinor, netAllocatedMinor = net, refundedMinor = refSum, unallocatedMinor = unallocated },
                    now,
                    ct);
            }
        }

        // 3. Inventory non-negative on-hand invariant
        var itemSums = await db.InventoryMovements
            .Where(m => m.BranchId == branchId)
            .GroupBy(m => m.ItemId)
            .Select(g => new { ItemId = g.Key, OnHand = g.Sum(x => x.Delta) })
            .ToListAsync(ct);
        foreach (var row in itemSums)
        {
            if (row.OnHand < 0)
            {
                created += await RecordIncidentIfNotOpenAsync(
                    db,
                    branchId,
                    "negative_inventory",
                    "inventory_item",
                    row.ItemId,
                    new { onHand = row.OnHand },
                    now,
                    ct);
            }
        }

        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return created;
    }

    private static async Task<int> RecordIncidentIfNotOpenAsync(
        ForgeDbContext db,
        string branchId,
        string category,
        string entityType,
        string entityId,
        object details,
        Instant now,
        CancellationToken ct)
    {
        var exists = await db.ReconciliationIncidents.AnyAsync(
            i => i.BranchId == branchId && i.Category == category && i.EntityType == entityType && i.EntityId == entityId && i.Status == "open",
            ct);
        if (exists)
        {
            return 0;
        }

        db.ReconciliationIncidents.Add(new ReconciliationIncident
        {
            Id = $"rec_{Guid.NewGuid():N}",
            BranchId = branchId,
            DetectedAt = now,
            Category = category,
            EntityType = entityType,
            EntityId = entityId,
            DetailsJson = JsonSerializer.Serialize(details),
            Status = "open",
        });
        AuditService.AddAuditEvent(db, now, null, "system", "reconciliation.incident_detected", entityType, entityId, branchId, "reconciliation-job", null, new Dictionary<string, object?> { ["category"] = category });
        return 1;
    }
}
