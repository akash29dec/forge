namespace Forge.Domain.Entities;

public sealed class Branch
{
    public string Id { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string TimeZone { get; set; } = string.Empty;
    public string Currency { get; set; } = "INR";
    public string DefaultCountryCode { get; set; } = string.Empty;
    public short FinancialYearStartMonth { get; set; } = 4;
    public bool IsDefault { get; set; } = true;
    public int Version { get; set; } = 1;
    public NodaTime.Instant CreatedAt { get; set; }
}

public sealed class SetupToken
{
    public string Id { get; set; } = string.Empty;
    public string TokenHash { get; set; } = string.Empty;
    public NodaTime.Instant ExpiresAt { get; set; }
    public NodaTime.Instant? UsedAt { get; set; }
    public NodaTime.Instant CreatedAt { get; set; }
}

public sealed class User
{
    public string Id { get; set; } = string.Empty;
    public string Email { get; set; } = string.Empty;
    public string DisplayName { get; set; } = string.Empty;
    public string PasswordHash { get; set; } = string.Empty;
    public string Role { get; set; } = string.Empty;
    public string Status { get; set; } = "active";
    public bool MustChangePassword { get; set; }
    public int FailedLoginCount { get; set; }
    public NodaTime.Instant? LockedUntil { get; set; }
    public string SecurityStamp { get; set; } = string.Empty;
    public string? MemberId { get; set; }
    public string? TrainerId { get; set; }
    public bool MfaEnabled { get; set; }
    public int Version { get; set; } = 1;
    public NodaTime.Instant CreatedAt { get; set; }
    public NodaTime.Instant? LastLoginAt { get; set; }
}

public sealed class UserBranch
{
    public string UserId { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
}

public sealed class Session
{
    public string Id { get; set; } = string.Empty; // SHA-256 hash of raw cookie token
    public string UserId { get; set; } = string.Empty;
    public string? ActiveBranchId { get; set; }
    public NodaTime.Instant CreatedAt { get; set; }
    public NodaTime.Instant LastSeenAt { get; set; }
    public NodaTime.Instant IdleExpiresAt { get; set; }
    public NodaTime.Instant AbsoluteExpiresAt { get; set; }
    public NodaTime.Instant? RevokedAt { get; set; }
    public string? RevokeReason { get; set; }
    public string ClientSummary { get; set; } = string.Empty;
}

public sealed class Setting
{
    public string BranchId { get; set; } = string.Empty;
    public string Key { get; set; } = string.Empty;
    public string ValueJson { get; set; } = "{}";
    public int Version { get; set; } = 1;
    public string UpdatedBy { get; set; } = string.Empty;
    public NodaTime.Instant UpdatedAt { get; set; }
}

public sealed class MemberSequence
{
    public string BranchId { get; set; } = string.Empty;
    public int LastNumber { get; set; }
}

public sealed class Member
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string MemberCode { get; set; } = string.Empty;
    public string FirstName { get; set; } = string.Empty;
    public string LastName { get; set; } = string.Empty;
    public string? Phone { get; set; }
    public bool AllowDuplicatePhone { get; set; }
    public string? DuplicatePhoneReason { get; set; }
    public string? Email { get; set; }
    public string? Notes { get; set; }
    public string? LegacyReference { get; set; }
    public string Status { get; set; } = "active"; // active | anonymized
    public int Version { get; set; } = 1;
    public NodaTime.Instant CreatedAt { get; set; }
    public NodaTime.Instant? AnonymizedAt { get; set; }
}

public sealed class DeletionRequest
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string MemberId { get; set; } = string.Empty;
    public string RequestedByUserId { get; set; } = string.Empty;
    public string Reason { get; set; } = string.Empty;
    public string Status { get; set; } = "pending"; // pending | approved | rejected
    public string? ReviewedByUserId { get; set; }
    public NodaTime.Instant? ReviewedAt { get; set; }
    public NodaTime.Instant CreatedAt { get; set; }
}

public sealed class PrivacyActionTombstone
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string TargetType { get; set; } = string.Empty;
    public string TargetId { get; set; } = string.Empty;
    public string ActionType { get; set; } = string.Empty;
    public NodaTime.Instant EffectiveAt { get; set; }
    public string ReasonCode { get; set; } = string.Empty;
    public string CreatedBy { get; set; } = string.Empty;
    public NodaTime.Instant CreatedAt { get; set; }
}

public sealed class Trainer
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string Specialty { get; set; } = string.Empty;
    public string? Phone { get; set; }
    public string? Email { get; set; }
    public string Status { get; set; } = "active"; // active | inactive
    public int Version { get; set; } = 1;
    public NodaTime.Instant CreatedAt { get; set; }
}

public sealed class TrainerAvailability
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string TrainerId { get; set; } = string.Empty;
    public NodaTime.Instant StartsAt { get; set; }
    public NodaTime.Instant EndsAt { get; set; }
    public NodaTime.Instant CreatedAt { get; set; }
}

public sealed class TrainerAssignment
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string MemberId { get; set; } = string.Empty;
    public string TrainerId { get; set; } = string.Empty;
    public NodaTime.LocalDate AssignedFrom { get; set; }
    public NodaTime.LocalDate? AssignedTo { get; set; }
    public string AssignedBy { get; set; } = string.Empty;
    public NodaTime.Instant CreatedAt { get; set; }
}

public sealed class Plan
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    public bool Active { get; set; } = true;
    public int Version { get; set; } = 1;
    public NodaTime.Instant CreatedAt { get; set; }
}

public sealed class PlanVersion
{
    public string Id { get; set; } = string.Empty;
    public string PlanId { get; set; } = string.Empty;
    public int VersionNo { get; set; }
    public int DurationDays { get; set; }
    public long PriceMinor { get; set; }
    public string Currency { get; set; } = "INR";
    public bool FreezeAllowed { get; set; }
    public int MaxFreezeDays { get; set; }
    public NodaTime.LocalDate EffectiveFrom { get; set; }
    public NodaTime.Instant CreatedAt { get; set; }
}

public sealed class Membership
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string MemberId { get; set; } = string.Empty;
    public string PlanVersionId { get; set; } = string.Empty;
    public string? PreviousMembershipId { get; set; }
    public NodaTime.LocalDate StartDate { get; set; }
    public NodaTime.LocalDate EndDate { get; set; }
    public string Status { get; set; } = "active"; // scheduled | active | frozen | cancelled | expired
    public NodaTime.LocalDate? CancelEffectiveDate { get; set; }
    public long PriceMinor { get; set; }
    public string Currency { get; set; } = "INR";
    public string CreatedBy { get; set; } = string.Empty;
    public NodaTime.Instant CreatedAt { get; set; }
}

public sealed class MembershipEvent
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string MembershipId { get; set; } = string.Empty;
    public string EventKey { get; set; } = string.Empty;
    public string Type { get; set; } = string.Empty;
    public NodaTime.LocalDate OccurredOn { get; set; }
    public string? ActorUserId { get; set; }
    public string PayloadJson { get; set; } = "{}";
    public NodaTime.Instant CreatedAt { get; set; }
}

public sealed class Freeze
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string MembershipId { get; set; } = string.Empty;
    public NodaTime.LocalDate StartDate { get; set; }
    public NodaTime.LocalDate PlannedResumeDate { get; set; }
    public int RemainingDays { get; set; }
    public NodaTime.LocalDate? ResumedOn { get; set; }
    public NodaTime.LocalDate? NewEndDate { get; set; }
    public string Status { get; set; } = "scheduled"; // scheduled | active | resumed | cancelled
    public string Reason { get; set; } = string.Empty;
    public string CreatedBy { get; set; } = string.Empty;
    public NodaTime.Instant CreatedAt { get; set; }
}

public sealed class JobCheckpoint
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string JobType { get; set; } = string.Empty;
    public NodaTime.LocalDate? EffectiveThroughGymDay { get; set; }
    public NodaTime.Instant UpdatedAt { get; set; }
    public string? LastSuccessfulRunId { get; set; }
}

public sealed class JobRun
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string JobType { get; set; } = string.Empty;
    public NodaTime.Instant StartedAt { get; set; }
    public NodaTime.Instant? CompletedAt { get; set; }
    public NodaTime.LocalDate EffectiveFromGymDay { get; set; }
    public NodaTime.LocalDate EffectiveThroughGymDay { get; set; }
    public string Status { get; set; } = "running";
    public int ProcessedCount { get; set; }
    public int FailedCount { get; set; }
    public string? SafeErrorSummary { get; set; }
}

public sealed class InvoiceSequence
{
    public string BranchId { get; set; } = string.Empty;
    public int FinancialYear { get; set; }
    public int LastNumber { get; set; }
}

public sealed class Invoice
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string MemberId { get; set; } = string.Empty;
    public string? MembershipId { get; set; }
    public string Number { get; set; } = string.Empty;
    public NodaTime.LocalDate IssueDate { get; set; }
    public NodaTime.LocalDate DueDate { get; set; }
    public string Status { get; set; } = "open"; // open | partially_paid | paid | void
    public long TotalMinor { get; set; }
    public string Currency { get; set; } = "INR";
    public string? VoidReason { get; set; }
    public string? VoidedBy { get; set; }
    public NodaTime.Instant? VoidedAt { get; set; }
    public int Version { get; set; } = 1;
    public string CreatedBy { get; set; } = string.Empty;
    public NodaTime.Instant CreatedAt { get; set; }
}

public sealed class InvoiceLine
{
    public string Id { get; set; } = string.Empty;
    public string InvoiceId { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    public int Quantity { get; set; }
    public long UnitPriceMinor { get; set; }
    public long AmountMinor { get; set; }
    public string? PlanVersionId { get; set; }
}

public sealed class Payment
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string MemberId { get; set; } = string.Empty;
    public long AmountMinor { get; set; }
    public string Currency { get; set; } = "INR";
    public string Method { get; set; } = string.Empty;
    public NodaTime.Instant ReceivedAt { get; set; }
    public string? ExternalReference { get; set; }
    public string RecordedBy { get; set; } = string.Empty;
    public NodaTime.Instant CreatedAt { get; set; }
}

public sealed class Refund
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string PaymentId { get; set; } = string.Empty;
    public long AmountMinor { get; set; }
    public string Reason { get; set; } = string.Empty;
    public string ApprovedBy { get; set; } = string.Empty;
    public string CreatedBy { get; set; } = string.Empty;
    public NodaTime.Instant CreatedAt { get; set; }
}

public sealed class PaymentAllocation
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string PaymentId { get; set; } = string.Empty;
    public string InvoiceId { get; set; } = string.Empty;
    public long AmountMinor { get; set; }
    public string? RefundId { get; set; }
    public string? Reason { get; set; }
    public string CreatedBy { get; set; } = string.Empty;
    public NodaTime.Instant CreatedAt { get; set; }
}

public sealed class Attendance
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string MemberId { get; set; } = string.Empty;
    public NodaTime.Instant CheckedInAt { get; set; }
    public NodaTime.LocalDate GymDay { get; set; }
    public string Source { get; set; } = "desk"; // desk | manual_override
    public string RecordedBy { get; set; } = string.Empty;
    public string? OverrideReason { get; set; }
    public NodaTime.Instant CreatedAt { get; set; }
}

public sealed class GymClass
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string? TrainerId { get; set; }
    public NodaTime.Instant StartsAt { get; set; }
    public NodaTime.Instant EndsAt { get; set; }
    public int Capacity { get; set; }
    public string DeliveryMode { get; set; } = "in_person"; // in_person | google_meet | zoom | hybrid
    public string? MeetingUrl { get; set; }
    public string? Location { get; set; }
    public string Status { get; set; } = "scheduled"; // scheduled | cancelled
    public int Version { get; set; } = 1;
    public string CreatedBy { get; set; } = string.Empty;
    public NodaTime.Instant CreatedAt { get; set; }
}

public sealed class Booking
{
    public string Id { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string ClassId { get; set; } = string.Empty;
    public string MemberId { get; set; } = string.Empty;
    public string Status { get; set; } = "booked"; // booked | waitlisted | skipped | cancelled
    public int? WaitlistSeq { get; set; }
    public string? SkipReason { get; set; }
    public bool LateCancel { get; set; }
    public string CreatedBy { get; set; } = string.Empty;
    public NodaTime.Instant CreatedAt { get; set; }
    public NodaTime.Instant? CancelledAt { get; set; }
}

public sealed class AuditEvent
{
    public string Id { get; set; } = string.Empty;
    public NodaTime.Instant OccurredAt { get; set; }
    public string? ActorUserId { get; set; }
    public string ActorRole { get; set; } = string.Empty;
    public string Action { get; set; } = string.Empty;
    public string EntityType { get; set; } = string.Empty;
    public string EntityId { get; set; } = string.Empty;
    public string BranchId { get; set; } = string.Empty;
    public string MetadataJson { get; set; } = "{}";
    public string RequestId { get; set; } = string.Empty;
    public string? IpAddress { get; set; }
}

public sealed class IdempotencyRecord
{
    public string BranchId { get; set; } = string.Empty;
    public string UserId { get; set; } = string.Empty;
    public string Key { get; set; } = string.Empty;
    public string RequestHash { get; set; } = string.Empty;
    public string Status { get; set; } = "in_progress"; // in_progress | completed
    public int? ResponseStatus { get; set; }
    public string? ResponseBodyJson { get; set; }
    public NodaTime.Instant CreatedAt { get; set; }
    public NodaTime.Instant ExpiresAt { get; set; }
}
