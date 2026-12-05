using Forge.Domain.Entities;
using Forge.Domain.Exceptions;
using Forge.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Forge.Infrastructure.Services;

/// <summary>
/// Deterministic PostgreSQL SELECT ... FOR UPDATE row-locking helpers (Part 1 A8.2, Part 2 Sec 12.2).
/// Global lock order: Branch/Sequence -> Member/Membership (PK) -> Payment (PK) -> Invoice (PK) -> Dependent.
/// </summary>
public static class RowLockHelper
{
    public static Task AcquireAdvisoryLockAsync(ForgeDbContext db, string lockKey, CancellationToken ct) =>
        db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({lockKey}, 0));", ct);

    public static async Task<Member> LockMemberAsync(ForgeDbContext db, string branchId, string memberId, CancellationToken ct)
    {
        var member = await db.Members
            .FromSqlInterpolated($"SELECT * FROM members WHERE id = {memberId} AND branch_id = {branchId} FOR UPDATE")
            .FirstOrDefaultAsync(ct);

        return member ?? throw new DomainException("https://forge.invalid/problems/not-found", "Member not found.", 404);
    }

    public static async Task<Payment> LockPaymentAsync(ForgeDbContext db, string branchId, string paymentId, CancellationToken ct)
    {
        // `payments` is append-only (forge_app has SELECT, INSERT only; SELECT ... FOR UPDATE requires UPDATE privilege).
        // Use a transaction-scoped 64-bit advisory lock in the same global lock hierarchy to serialize allocations/refunds.
        await AcquireAdvisoryLockAsync(db, $"payment:{branchId}:{paymentId}", ct);

        var payment = await db.Payments
            .FirstOrDefaultAsync(p => p.Id == paymentId && p.BranchId == branchId, ct);

        return payment ?? throw new DomainException("https://forge.invalid/problems/not-found", "Payment not found.", 404);
    }

    public static async Task<List<Invoice>> LockInvoicesOrderedAsync(
        ForgeDbContext db,
        string branchId,
        IEnumerable<string> invoiceIds,
        CancellationToken ct)
    {
        var ids = invoiceIds.Distinct(StringComparer.Ordinal).OrderBy(x => x, StringComparer.Ordinal).ToArray();
        if (ids.Length == 0)
        {
            return [];
        }

        var locked = new List<Invoice>(ids.Length);
        foreach (var id in ids)
        {
            var inv = await db.Invoices
                .FromSqlInterpolated($"SELECT * FROM invoices WHERE id = {id} AND branch_id = {branchId} FOR UPDATE")
                .FirstOrDefaultAsync(ct);
            if (inv is null)
            {
                throw new DomainException("https://forge.invalid/problems/not-found", $"Invoice '{id}' not found.", 404);
            }
            locked.Add(inv);
        }

        return locked;
    }

    public static async Task<GymClass> LockClassAsync(ForgeDbContext db, string branchId, string classId, CancellationToken ct)
    {
        var cls = await db.Classes
            .FromSqlInterpolated($"SELECT * FROM classes WHERE id = {classId} AND branch_id = {branchId} FOR UPDATE")
            .FirstOrDefaultAsync(ct);

        return cls ?? throw new DomainException("https://forge.invalid/problems/not-found", "Class not found.", 404);
    }

    public static async Task<Lead> LockLeadAsync(ForgeDbContext db, string branchId, string leadId, CancellationToken ct)
    {
        var lead = await db.Leads
            .FromSqlInterpolated($"SELECT * FROM leads WHERE id = {leadId} AND branch_id = {branchId} FOR UPDATE")
            .FirstOrDefaultAsync(ct);

        return lead ?? throw new DomainException("https://forge.invalid/problems/not-found", "Lead not found.", 404);
    }

    public static async Task<InventoryItem> LockInventoryItemAsync(ForgeDbContext db, string branchId, string itemId, CancellationToken ct)
    {
        var item = await db.InventoryItems
            .FromSqlInterpolated($"SELECT * FROM inventory_items WHERE id = {itemId} AND branch_id = {branchId} FOR UPDATE")
            .FirstOrDefaultAsync(ct);

        return item ?? throw new DomainException("https://forge.invalid/problems/not-found", "Inventory item not found.", 404);
    }

    public static async Task<string> NextMemberCodeAsync(ForgeDbContext db, string branchId, CancellationToken ct)
    {
        var seq = await db.MemberSequences
            .FromSqlInterpolated($"SELECT * FROM member_sequences WHERE branch_id = {branchId} FOR UPDATE")
            .FirstOrDefaultAsync(ct);

        if (seq is null)
        {
            seq = new MemberSequence { BranchId = branchId, LastNumber = 0 };
            db.MemberSequences.Add(seq);
        }

        seq.LastNumber += 1;
        await db.SaveChangesAsync(ct);
        return $"M-{seq.LastNumber:D6}";
    }

    public static async Task<string> NextInvoiceNumberAsync(
        ForgeDbContext db,
        Branch branch,
        NodaTime.LocalDate issueDate,
        CancellationToken ct)
    {
        // Financial year starts at branch.FinancialYearStartMonth (default 4 -> April)
        var fy = issueDate.Month >= branch.FinancialYearStartMonth
            ? issueDate.Year
            : issueDate.Year - 1;

        var seq = await db.InvoiceSequences
            .FromSqlInterpolated($"SELECT * FROM invoice_sequences WHERE branch_id = {branch.Id} AND financial_year = {fy} FOR UPDATE")
            .FirstOrDefaultAsync(ct);

        if (seq is null)
        {
            seq = new InvoiceSequence { BranchId = branch.Id, FinancialYear = fy, LastNumber = 0 };
            db.InvoiceSequences.Add(seq);
        }

        seq.LastNumber += 1;
        await db.SaveChangesAsync(ct);
        return $"INV-{fy}-{seq.LastNumber:D6}";
    }
}
