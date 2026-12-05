using NodaTime;

namespace Forge.Domain.Entities;

public sealed class Lead
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string FirstName { get; set; } = string.Empty;
    public string LastName { get; set; } = string.Empty;
    public string Phone { get; set; } = string.Empty;
    public string? Email { get; set; }
    public string Source { get; set; } = "walk_in";
    public string Stage { get; set; } = "new";
    public Instant? TrialAt { get; set; }
    public LocalDate? FollowUpOn { get; set; }
    public string OwnerUserId { get; set; } = string.Empty;
    public string? LostReason { get; set; }
    public string? ConvertedMemberId { get; set; }
    public int Version { get; set; } = 1;
    public Instant CreatedAt { get; set; }
}

public sealed class LeadActivity
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string LeadId { get; set; } = string.Empty;
    public string Type { get; set; } = string.Empty;
    public string Note { get; set; } = string.Empty;
    public Instant OccurredAt { get; set; }
    public string ActorUserId { get; set; } = string.Empty;
}

public sealed class RenewalFollowUp
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string MembershipId { get; set; } = string.Empty;
    public string Status { get; set; } = "open"; // open | closed
    public string Outcome { get; set; } = "contacted";
    public string Note { get; set; } = string.Empty;
    public LocalDate? FollowUpOn { get; set; }
    public string CreatedBy { get; set; } = string.Empty;
    public Instant CreatedAt { get; set; }
    public Instant? ClosedAt { get; set; }
}

public sealed class WorkoutPlan
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string MemberId { get; set; } = string.Empty;
    public string TrainerId { get; set; } = string.Empty;
    public string Title { get; set; } = string.Empty;
    public Instant CreatedAt { get; set; }
}

public sealed class WorkoutPlanVersion
{
    public string Id { get; set; } = string.Empty;
    public string PlanId { get; set; } = string.Empty;
    public int VersionNo { get; set; } = 1;
    public string ContentJson { get; set; } = "{}";
    public string CreatedBy { get; set; } = string.Empty;
    public Instant CreatedAt { get; set; }
    public Instant? PublishedAt { get; set; }
}

public sealed class Consent
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string MemberId { get; set; } = string.Empty;
    public string Purpose { get; set; } = "assessments";
    public Instant GrantedAt { get; set; }
    public Instant? WithdrawnAt { get; set; }
    public string EvidenceNote { get; set; } = string.Empty;
    public string RecordedBy { get; set; } = string.Empty;
    public Instant CreatedAt { get; set; }
}

public sealed class Assessment
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string MemberId { get; set; } = string.Empty;
    public LocalDate AssessedOn { get; set; }
    public string AssessorUserId { get; set; } = string.Empty;
    public string MeasuresJson { get; set; } = "{}";
    public string? Notes { get; set; }
    public string ConsentId { get; set; } = string.Empty;
    public Instant? DeletedAt { get; set; }
    public Instant CreatedAt { get; set; }
}

public sealed class Expense
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string Category { get; set; } = string.Empty;
    public long AmountMinor { get; set; }
    public string Currency { get; set; } = "INR";
    public LocalDate ExpenseDate { get; set; }
    public string Supplier { get; set; } = string.Empty;
    public string? Reference { get; set; }
    public string? ReversesExpenseId { get; set; }
    public string? ReversalReason { get; set; }
    public string CreatedBy { get; set; } = string.Empty;
    public Instant CreatedAt { get; set; }
}

public sealed class InventoryItem
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string Category { get; set; } = string.Empty;
    public string Unit { get; set; } = "pcs";
    public int ReorderThreshold { get; set; }
    public string Supplier { get; set; } = string.Empty;
    public long UnitCostMinor { get; set; }
    public string Currency { get; set; } = "INR";
    public int Version { get; set; } = 1;
    public Instant CreatedAt { get; set; }
}

public sealed class InventoryMovement
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string ItemId { get; set; } = string.Empty;
    public int Delta { get; set; }
    public string Reason { get; set; } = "received"; // received | issued | damaged | count_adjustment
    public string? Note { get; set; }
    public string CreatedBy { get; set; } = string.Empty;
    public Instant CreatedAt { get; set; }
}

public sealed class Asset
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string AssetTag { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string? SerialNumber { get; set; }
    public LocalDate? PurchaseDate { get; set; }
    public LocalDate? WarrantyUntil { get; set; }
    public string Location { get; set; } = string.Empty;
    public string Status { get; set; } = "in_service"; // in_service | out_of_service | retired
    public int Version { get; set; } = 1;
    public Instant CreatedAt { get; set; }
}

public sealed class MaintenanceTask
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string AssetId { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    public LocalDate DueOn { get; set; }
    public string Status { get; set; } = "open"; // open | in_progress | done
    public string? AssigneeUserId { get; set; }
    public Instant? CompletedAt { get; set; }
    public int Version { get; set; } = 1;
    public string CreatedBy { get; set; } = string.Empty;
    public Instant CreatedAt { get; set; }
}

public sealed class Announcement
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string Title { get; set; } = string.Empty;
    public string Body { get; set; } = string.Empty;
    public string Audience { get; set; } = "all_staff"; // all_staff | trainers | members
    public Instant PublishAt { get; set; }
    public Instant? ExpiresAt { get; set; }
    public int Version { get; set; } = 1;
    public string CreatedBy { get; set; } = string.Empty;
    public Instant CreatedAt { get; set; }
}

public sealed class ReconciliationIncident
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public Instant DetectedAt { get; set; }
    public string Category { get; set; } = string.Empty;
    public string EntityType { get; set; } = string.Empty;
    public string EntityId { get; set; } = string.Empty;
    public string DetailsJson { get; set; } = "{}";
    public string Status { get; set; } = "open"; // open | resolved
    public string? ResolvedBy { get; set; }
    public Instant? ResolvedAt { get; set; }
    public string? ResolutionNote { get; set; }
}

public sealed class ImportPreview
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string CreatedBy { get; set; } = string.Empty;
    public string FileHash { get; set; } = string.Empty;
    public int TotalRows { get; set; }
    public int ValidRowCount { get; set; }
    public string ParsedRowsJson { get; set; } = "[]";
    public string ErrorsJson { get; set; } = "[]";
    public Instant CreatedAt { get; set; }
    public Instant ExpiresAt { get; set; }
    public Instant? AppliedAt { get; set; }
}

public sealed class ExportArtifact
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string MemberId { get; set; } = string.Empty;
    public string TokenHash { get; set; } = string.Empty;
    public string FilePath { get; set; } = string.Empty;
    public string ContentType { get; set; } = "text/csv";
    public Instant CreatedAt { get; set; }
    public Instant ExpiresAt { get; set; }
    public Instant? DeletedAt { get; set; }
}

public sealed class LegalHold
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string MemberId { get; set; } = string.Empty;
    public string Reason { get; set; } = string.Empty;
    public bool Active { get; set; } = true;
    public string CreatedBy { get; set; } = string.Empty;
    public Instant CreatedAt { get; set; }
}
