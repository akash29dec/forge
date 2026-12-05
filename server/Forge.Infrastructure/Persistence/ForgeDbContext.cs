using Forge.Domain.Entities;
using Microsoft.AspNetCore.DataProtection.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;

namespace Forge.Infrastructure.Persistence;

public sealed class ForgeDbContext : DbContext, IDataProtectionKeyContext
{
    public ForgeDbContext(DbContextOptions<ForgeDbContext> options)
        : base(options)
    {
    }

    public DbSet<DataProtectionKey> DataProtectionKeys => Set<DataProtectionKey>();
    public DbSet<Branch> Branches => Set<Branch>();
    public DbSet<SetupToken> SetupTokens => Set<SetupToken>();
    public DbSet<User> Users => Set<User>();
    public DbSet<UserBranch> UserBranches => Set<UserBranch>();
    public DbSet<Session> Sessions => Set<Session>();
    public DbSet<Setting> Settings => Set<Setting>();
    public DbSet<MemberSequence> MemberSequences => Set<MemberSequence>();
    public DbSet<Member> Members => Set<Member>();
    public DbSet<DeletionRequest> DeletionRequests => Set<DeletionRequest>();
    public DbSet<PrivacyActionTombstone> PrivacyActionTombstones => Set<PrivacyActionTombstone>();
    public DbSet<Trainer> Trainers => Set<Trainer>();
    public DbSet<TrainerAvailability> TrainerAvailabilities => Set<TrainerAvailability>();
    public DbSet<TrainerAssignment> TrainerAssignments => Set<TrainerAssignment>();
    public DbSet<Plan> Plans => Set<Plan>();
    public DbSet<PlanVersion> PlanVersions => Set<PlanVersion>();
    public DbSet<Membership> Memberships => Set<Membership>();
    public DbSet<MembershipEvent> MembershipEvents => Set<MembershipEvent>();
    public DbSet<Freeze> Freezes => Set<Freeze>();
    public DbSet<JobCheckpoint> JobCheckpoints => Set<JobCheckpoint>();
    public DbSet<JobRun> JobRuns => Set<JobRun>();
    public DbSet<InvoiceSequence> InvoiceSequences => Set<InvoiceSequence>();
    public DbSet<Invoice> Invoices => Set<Invoice>();
    public DbSet<InvoiceLine> InvoiceLines => Set<InvoiceLine>();
    public DbSet<Payment> Payments => Set<Payment>();
    public DbSet<Refund> Refunds => Set<Refund>();
    public DbSet<PaymentAllocation> PaymentAllocations => Set<PaymentAllocation>();
    public DbSet<Attendance> Attendances => Set<Attendance>();
    public DbSet<GymClass> Classes => Set<GymClass>();
    public DbSet<Booking> Bookings => Set<Booking>();
    public DbSet<AuditEvent> AuditEvents => Set<AuditEvent>();
    public DbSet<IdempotencyRecord> IdempotencyRecords => Set<IdempotencyRecord>();
    public DbSet<Lead> Leads => Set<Lead>();
    public DbSet<LeadActivity> LeadActivities => Set<LeadActivity>();
    public DbSet<RenewalFollowUp> RenewalFollowUps => Set<RenewalFollowUp>();
    public DbSet<WorkoutPlan> WorkoutPlans => Set<WorkoutPlan>();
    public DbSet<WorkoutPlanVersion> WorkoutPlanVersions => Set<WorkoutPlanVersion>();
    public DbSet<Consent> Consents => Set<Consent>();
    public DbSet<Assessment> Assessments => Set<Assessment>();
    public DbSet<Expense> Expenses => Set<Expense>();
    public DbSet<InventoryItem> InventoryItems => Set<InventoryItem>();
    public DbSet<InventoryMovement> InventoryMovements => Set<InventoryMovement>();
    public DbSet<Asset> Assets => Set<Asset>();
    public DbSet<MaintenanceTask> MaintenanceTasks => Set<MaintenanceTask>();
    public DbSet<Announcement> Announcements => Set<Announcement>();
    public DbSet<ReconciliationIncident> ReconciliationIncidents => Set<ReconciliationIncident>();
    public DbSet<ImportPreview> ImportPreviews => Set<ImportPreview>();
    public DbSet<ExportArtifact> ExportArtifacts => Set<ExportArtifact>();
    public DbSet<LegalHold> LegalHolds => Set<LegalHold>();
    public DbSet<MfaCredential> MfaCredentials => Set<MfaCredential>();
    public DbSet<MfaRecoveryCode> MfaRecoveryCodes => Set<MfaRecoveryCode>();
    public DbSet<MfaChallenge> MfaChallenges => Set<MfaChallenge>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        modelBuilder.Entity<DataProtectionKey>(e =>
        {
            e.ToTable("data_protection_keys");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.FriendlyName).HasColumnName("friendly_name");
            e.Property(x => x.Xml).HasColumnName("xml");
        });

        modelBuilder.Entity<Branch>(e =>
        {
            e.ToTable("branches");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.Name).HasColumnName("name").IsRequired().HasMaxLength(200);
            e.Property(x => x.TimeZone).HasColumnName("time_zone").IsRequired().HasMaxLength(100);
            e.Property(x => x.Currency).HasColumnName("currency").IsRequired().HasMaxLength(3);
            e.Property(x => x.DefaultCountryCode).HasColumnName("default_country_code").IsRequired().HasMaxLength(8);
            e.Property(x => x.FinancialYearStartMonth).HasColumnName("financial_year_start_month");
            e.Property(x => x.IsDefault).HasColumnName("is_default");
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
        });

        modelBuilder.Entity<SetupToken>(e =>
        {
            e.ToTable("setup_tokens");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.TokenHash).HasColumnName("token_hash").IsRequired().HasMaxLength(128);
            e.Property(x => x.ExpiresAt).HasColumnName("expires_at");
            e.Property(x => x.UsedAt).HasColumnName("used_at");
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => x.TokenHash).IsUnique();
        });

        modelBuilder.Entity<User>(e =>
        {
            e.ToTable("users");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.Email).HasColumnName("email").IsRequired().HasMaxLength(320);
            e.Property(x => x.DisplayName).HasColumnName("display_name").IsRequired().HasMaxLength(200);
            e.Property(x => x.PasswordHash).HasColumnName("password_hash").IsRequired();
            e.Property(x => x.Role).HasColumnName("role").IsRequired().HasMaxLength(32);
            e.Property(x => x.Status).HasColumnName("status").IsRequired().HasMaxLength(32);
            e.Property(x => x.MustChangePassword).HasColumnName("must_change_password");
            e.Property(x => x.FailedLoginCount).HasColumnName("failed_login_count");
            e.Property(x => x.LockedUntil).HasColumnName("locked_until");
            e.Property(x => x.SecurityStamp).HasColumnName("security_stamp").IsRequired().HasMaxLength(128);
            e.Property(x => x.MemberId).HasColumnName("member_id");
            e.Property(x => x.TrainerId).HasColumnName("trainer_id");
            e.Property(x => x.MfaEnabled).HasColumnName("mfa_enabled");
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.LastLoginAt).HasColumnName("last_login_at");
            e.HasIndex(x => x.MemberId).IsUnique().HasFilter("member_id IS NOT NULL");
            e.HasIndex(x => x.TrainerId).IsUnique().HasFilter("trainer_id IS NOT NULL");
        });

        modelBuilder.Entity<UserBranch>(e =>
        {
            e.ToTable("user_branches");
            e.HasKey(x => new { x.UserId, x.BranchId });
            e.Property(x => x.UserId).HasColumnName("user_id");
            e.Property(x => x.BranchId).HasColumnName("branch_id");
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<Branch>().WithMany().HasForeignKey(x => x.BranchId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<Session>(e =>
        {
            e.ToTable("sessions");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id").HasMaxLength(128);
            e.Property(x => x.UserId).HasColumnName("user_id").IsRequired();
            e.Property(x => x.ActiveBranchId).HasColumnName("active_branch_id").HasMaxLength(64);
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.LastSeenAt).HasColumnName("last_seen_at");
            e.Property(x => x.IdleExpiresAt).HasColumnName("idle_expires_at");
            e.Property(x => x.AbsoluteExpiresAt).HasColumnName("absolute_expires_at");
            e.Property(x => x.RevokedAt).HasColumnName("revoked_at");
            e.Property(x => x.RevokeReason).HasColumnName("revoke_reason").HasMaxLength(100);
            e.Property(x => x.ClientSummary).HasColumnName("client_summary").HasMaxLength(200);
            e.HasIndex(x => x.UserId);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<Setting>(e =>
        {
            e.ToTable("settings");
            e.HasKey(x => new { x.BranchId, x.Key });
            e.Property(x => x.BranchId).HasColumnName("branch_id");
            e.Property(x => x.Key).HasColumnName("key").HasMaxLength(100);
            e.Property(x => x.ValueJson).HasColumnName("value").HasColumnType("jsonb");
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.Property(x => x.UpdatedBy).HasColumnName("updated_by");
            e.Property(x => x.UpdatedAt).HasColumnName("updated_at");
        });

        modelBuilder.Entity<MemberSequence>(e =>
        {
            e.ToTable("member_sequences");
            e.HasKey(x => x.BranchId);
            e.Property(x => x.BranchId).HasColumnName("branch_id");
            e.Property(x => x.LastNumber).HasColumnName("last_number");
        });

        modelBuilder.Entity<Member>(e =>
        {
            e.ToTable("members");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.MemberCode).HasColumnName("member_code").IsRequired().HasMaxLength(32);
            e.Property(x => x.FirstName).HasColumnName("first_name").IsRequired().HasMaxLength(120);
            e.Property(x => x.LastName).HasColumnName("last_name").IsRequired().HasMaxLength(120);
            e.Property(x => x.Phone).HasColumnName("phone").HasMaxLength(32);
            e.Property(x => x.AllowDuplicatePhone).HasColumnName("allow_duplicate_phone");
            e.Property(x => x.DuplicatePhoneReason).HasColumnName("duplicate_phone_reason").HasMaxLength(300);
            e.Property(x => x.Email).HasColumnName("email").HasMaxLength(320);
            e.Property(x => x.Notes).HasColumnName("notes").HasMaxLength(2000);
            e.Property(x => x.LegacyReference).HasColumnName("legacy_reference").HasMaxLength(128);
            e.Property(x => x.Status).HasColumnName("status").IsRequired().HasMaxLength(32);
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.AnonymizedAt).HasColumnName("anonymized_at");
            e.Property<string>("SearchText")
                .HasColumnName("search_text")
                .HasComputedColumnSql("first_name || ' ' || last_name || ' ' || member_code || ' ' || COALESCE(phone, '') || ' ' || COALESCE(email, '')", stored: true);
            e.HasIndex(x => new { x.BranchId, x.MemberCode }).IsUnique();
            e.HasIndex(x => new { x.BranchId, x.Phone })
                .IsUnique()
                .HasFilter("status <> 'anonymized' AND allow_duplicate_phone = false AND phone IS NOT NULL");
            e.HasIndex(x => new { x.BranchId, x.LegacyReference })
                .IsUnique()
                .HasFilter("legacy_reference IS NOT NULL");
            e.HasIndex(x => x.FirstName).HasMethod("gin").HasOperators("gin_trgm_ops");
            e.HasIndex(x => x.LastName).HasMethod("gin").HasOperators("gin_trgm_ops");
            e.HasIndex(x => x.Phone).HasMethod("gin").HasOperators("gin_trgm_ops");
            e.HasIndex(x => x.Email).HasMethod("gin").HasOperators("gin_trgm_ops");
            e.HasIndex(x => x.MemberCode).HasMethod("gin").HasOperators("gin_trgm_ops");
            e.HasIndex("SearchText").HasMethod("gin").HasOperators("gin_trgm_ops");
            e.HasIndex(x => new { x.BranchId, x.CreatedAt, x.Id });
            e.HasOne<Branch>().WithMany().HasForeignKey(x => x.BranchId);
        });

        modelBuilder.Entity<DeletionRequest>(e =>
        {
            e.ToTable("deletion_requests");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.MemberId).HasColumnName("member_id").IsRequired();
            e.Property(x => x.RequestedByUserId).HasColumnName("requested_by_user_id").IsRequired();
            e.Property(x => x.Reason).HasColumnName("reason").IsRequired().HasMaxLength(500);
            e.Property(x => x.Status).HasColumnName("status").IsRequired().HasMaxLength(32);
            e.Property(x => x.ReviewedByUserId).HasColumnName("reviewed_by_user_id");
            e.Property(x => x.ReviewedAt).HasColumnName("reviewed_at");
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => x.MemberId).IsUnique().HasFilter("status = 'pending'");
        });

        modelBuilder.Entity<PrivacyActionTombstone>(e =>
        {
            e.ToTable("privacy_action_tombstones");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.TargetType).HasColumnName("target_type").IsRequired().HasMaxLength(64);
            e.Property(x => x.TargetId).HasColumnName("target_id").IsRequired().HasMaxLength(128);
            e.Property(x => x.ActionType).HasColumnName("action_type").IsRequired().HasMaxLength(64);
            e.Property(x => x.EffectiveAt).HasColumnName("effective_at");
            e.Property(x => x.ReasonCode).HasColumnName("reason_code").IsRequired().HasMaxLength(64);
            e.Property(x => x.CreatedBy).HasColumnName("created_by").IsRequired();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
        });

        modelBuilder.Entity<Trainer>(e =>
        {
            e.ToTable("trainers");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.Name).HasColumnName("name").IsRequired().HasMaxLength(200);
            e.Property(x => x.Specialty).HasColumnName("specialty").IsRequired().HasMaxLength(200);
            e.Property(x => x.Phone).HasColumnName("phone").HasMaxLength(32);
            e.Property(x => x.Email).HasColumnName("email").HasMaxLength(320);
            e.Property(x => x.Status).HasColumnName("status").IsRequired().HasMaxLength(32);
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => x.BranchId);
        });

        modelBuilder.Entity<TrainerAvailability>(e =>
        {
            e.ToTable("trainer_availability", t => t.HasCheckConstraint("ck_trainer_avail_range", "ends_at > starts_at"));
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.TrainerId).HasColumnName("trainer_id").IsRequired();
            e.Property(x => x.StartsAt).HasColumnName("starts_at");
            e.Property(x => x.EndsAt).HasColumnName("ends_at");
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasOne<Trainer>().WithMany().HasForeignKey(x => x.TrainerId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<TrainerAssignment>(e =>
        {
            e.ToTable("trainer_assignments");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.MemberId).HasColumnName("member_id").IsRequired();
            e.Property(x => x.TrainerId).HasColumnName("trainer_id").IsRequired();
            e.Property(x => x.AssignedFrom).HasColumnName("assigned_from");
            e.Property(x => x.AssignedTo).HasColumnName("assigned_to");
            e.Property(x => x.AssignedBy).HasColumnName("assigned_by").IsRequired();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => x.MemberId).IsUnique().HasFilter("assigned_to IS NULL");
        });

        modelBuilder.Entity<Plan>(e =>
        {
            e.ToTable("plans");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.Name).HasColumnName("name").IsRequired().HasMaxLength(200);
            e.Property(x => x.Description).HasColumnName("description").HasMaxLength(1000);
            e.Property(x => x.Active).HasColumnName("active");
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => x.BranchId);
        });

        modelBuilder.Entity<PlanVersion>(e =>
        {
            e.ToTable("plan_versions", t =>
            {
                t.HasCheckConstraint("ck_plan_version_duration", "duration_days > 0");
                t.HasCheckConstraint("ck_plan_version_price", "price_minor >= 0");
                t.HasCheckConstraint("ck_plan_version_freeze", "max_freeze_days >= 0");
            });
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.PlanId).HasColumnName("plan_id").IsRequired();
            e.Property(x => x.VersionNo).HasColumnName("version_no");
            e.Property(x => x.DurationDays).HasColumnName("duration_days");
            e.Property(x => x.PriceMinor).HasColumnName("price_minor");
            e.Property(x => x.Currency).HasColumnName("currency").IsRequired().HasMaxLength(3);
            e.Property(x => x.FreezeAllowed).HasColumnName("freeze_allowed");
            e.Property(x => x.MaxFreezeDays).HasColumnName("max_freeze_days");
            e.Property(x => x.EffectiveFrom).HasColumnName("effective_from");
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => new { x.PlanId, x.VersionNo }).IsUnique();
            e.HasOne<Plan>().WithMany().HasForeignKey(x => x.PlanId);
        });

        modelBuilder.Entity<Membership>(e =>
        {
            e.ToTable("memberships", t => t.HasCheckConstraint("ck_memberships_dates", "end_date >= start_date"));
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.MemberId).HasColumnName("member_id").IsRequired();
            e.Property(x => x.PlanVersionId).HasColumnName("plan_version_id").IsRequired();
            e.Property(x => x.PreviousMembershipId).HasColumnName("previous_membership_id");
            e.Property(x => x.StartDate).HasColumnName("start_date");
            e.Property(x => x.EndDate).HasColumnName("end_date");
            e.Property(x => x.Status).HasColumnName("status").IsRequired().HasMaxLength(32);
            e.Property(x => x.CancelEffectiveDate).HasColumnName("cancel_effective_date");
            e.Property(x => x.PriceMinor).HasColumnName("price_minor");
            e.Property(x => x.Currency).HasColumnName("currency").IsRequired().HasMaxLength(3);
            e.Property(x => x.CreatedBy).HasColumnName("created_by").IsRequired();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => x.PreviousMembershipId).IsUnique().HasFilter("previous_membership_id IS NOT NULL");
            e.HasIndex(x => new { x.BranchId, x.MemberId, x.Status });
        });

        modelBuilder.Entity<MembershipEvent>(e =>
        {
            e.ToTable("membership_events");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.MembershipId).HasColumnName("membership_id").IsRequired();
            e.Property(x => x.EventKey).HasColumnName("event_key").IsRequired().HasMaxLength(200);
            e.Property(x => x.Type).HasColumnName("type").IsRequired().HasMaxLength(64);
            e.Property(x => x.OccurredOn).HasColumnName("occurred_on");
            e.Property(x => x.ActorUserId).HasColumnName("actor_user_id");
            e.Property(x => x.PayloadJson).HasColumnName("payload").HasColumnType("jsonb");
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => x.EventKey).IsUnique();
        });

        modelBuilder.Entity<Freeze>(e =>
        {
            e.ToTable("freezes", t => t.HasCheckConstraint("ck_freezes_dates", "planned_resume_date > start_date"));
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.MembershipId).HasColumnName("membership_id").IsRequired();
            e.Property(x => x.StartDate).HasColumnName("start_date");
            e.Property(x => x.PlannedResumeDate).HasColumnName("planned_resume_date");
            e.Property(x => x.RemainingDays).HasColumnName("remaining_days");
            e.Property(x => x.ResumedOn).HasColumnName("resumed_on");
            e.Property(x => x.NewEndDate).HasColumnName("new_end_date");
            e.Property(x => x.Status).HasColumnName("status").IsRequired().HasMaxLength(32);
            e.Property(x => x.Reason).HasColumnName("reason").IsRequired().HasMaxLength(300);
            e.Property(x => x.CreatedBy).HasColumnName("created_by").IsRequired();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => x.MembershipId).IsUnique().HasFilter("status IN ('scheduled', 'active')");
        });

        modelBuilder.Entity<JobCheckpoint>(e =>
        {
            e.ToTable("job_checkpoints");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.JobType).HasColumnName("job_type").IsRequired().HasMaxLength(64);
            e.Property(x => x.EffectiveThroughGymDay).HasColumnName("effective_through_gym_day");
            e.Property(x => x.UpdatedAt).HasColumnName("updated_at");
            e.Property(x => x.LastSuccessfulRunId).HasColumnName("last_successful_run_id");
            e.HasIndex(x => new { x.BranchId, x.JobType }).IsUnique();
        });

        modelBuilder.Entity<JobRun>(e =>
        {
            e.ToTable("job_runs");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.JobType).HasColumnName("job_type").IsRequired().HasMaxLength(64);
            e.Property(x => x.StartedAt).HasColumnName("started_at");
            e.Property(x => x.CompletedAt).HasColumnName("completed_at");
            e.Property(x => x.EffectiveFromGymDay).HasColumnName("effective_from_gym_day");
            e.Property(x => x.EffectiveThroughGymDay).HasColumnName("effective_through_gym_day");
            e.Property(x => x.Status).HasColumnName("status").IsRequired().HasMaxLength(32);
            e.Property(x => x.ProcessedCount).HasColumnName("processed_count");
            e.Property(x => x.FailedCount).HasColumnName("failed_count");
            e.Property(x => x.SafeErrorSummary).HasColumnName("safe_error_summary").HasMaxLength(500);
        });

        modelBuilder.Entity<InvoiceSequence>(e =>
        {
            e.ToTable("invoice_sequences");
            e.HasKey(x => new { x.BranchId, x.FinancialYear });
            e.Property(x => x.BranchId).HasColumnName("branch_id");
            e.Property(x => x.FinancialYear).HasColumnName("financial_year");
            e.Property(x => x.LastNumber).HasColumnName("last_number");
        });

        modelBuilder.Entity<Invoice>(e =>
        {
            e.ToTable("invoices", t => t.HasCheckConstraint("ck_invoices_total", "total_minor >= 0"));
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.MemberId).HasColumnName("member_id").IsRequired();
            e.Property(x => x.MembershipId).HasColumnName("membership_id");
            e.Property(x => x.Number).HasColumnName("number").IsRequired().HasMaxLength(64);
            e.Property(x => x.IssueDate).HasColumnName("issue_date");
            e.Property(x => x.DueDate).HasColumnName("due_date");
            e.Property(x => x.Status).HasColumnName("status").IsRequired().HasMaxLength(32);
            e.Property(x => x.TotalMinor).HasColumnName("total_minor");
            e.Property(x => x.Currency).HasColumnName("currency").IsRequired().HasMaxLength(3);
            e.Property(x => x.VoidReason).HasColumnName("void_reason").HasMaxLength(300);
            e.Property(x => x.VoidedBy).HasColumnName("voided_by");
            e.Property(x => x.VoidedAt).HasColumnName("voided_at");
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.Property(x => x.CreatedBy).HasColumnName("created_by").IsRequired();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => new { x.BranchId, x.Number }).IsUnique();
            e.HasIndex(x => new { x.BranchId, x.Status, x.DueDate });
            e.HasIndex(x => new { x.BranchId, x.MemberId, x.Status });
        });

        modelBuilder.Entity<InvoiceLine>(e =>
        {
            e.ToTable("invoice_lines", t =>
            {
                t.HasCheckConstraint("ck_inv_line_qty", "quantity > 0");
                t.HasCheckConstraint("ck_inv_line_unit", "unit_price_minor >= 0");
                t.HasCheckConstraint("ck_inv_line_amt", "amount_minor >= 0");
            });
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.InvoiceId).HasColumnName("invoice_id").IsRequired();
            e.Property(x => x.Description).HasColumnName("description").IsRequired().HasMaxLength(300);
            e.Property(x => x.Quantity).HasColumnName("quantity");
            e.Property(x => x.UnitPriceMinor).HasColumnName("unit_price_minor");
            e.Property(x => x.AmountMinor).HasColumnName("amount_minor");
            e.Property(x => x.PlanVersionId).HasColumnName("plan_version_id");
            e.HasOne<Invoice>().WithMany().HasForeignKey(x => x.InvoiceId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<Payment>(e =>
        {
            e.ToTable("payments", t => t.HasCheckConstraint("ck_payments_amt", "amount_minor > 0"));
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.MemberId).HasColumnName("member_id").IsRequired();
            e.Property(x => x.AmountMinor).HasColumnName("amount_minor");
            e.Property(x => x.Currency).HasColumnName("currency").IsRequired().HasMaxLength(3);
            e.Property(x => x.Method).HasColumnName("method").IsRequired().HasMaxLength(64);
            e.Property(x => x.ReceivedAt).HasColumnName("received_at");
            e.Property(x => x.ExternalReference).HasColumnName("external_reference").HasMaxLength(128);
            e.Property(x => x.RecordedBy).HasColumnName("recorded_by").IsRequired();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => new { x.BranchId, x.Method, x.ExternalReference })
                .IsUnique()
                .HasFilter("external_reference IS NOT NULL");
            e.HasIndex(x => new { x.BranchId, x.MemberId });
            e.HasIndex(x => new { x.BranchId, x.ReceivedAt });
        });

        modelBuilder.Entity<Refund>(e =>
        {
            e.ToTable("refunds", t => t.HasCheckConstraint("ck_refunds_amt", "amount_minor > 0"));
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.PaymentId).HasColumnName("payment_id").IsRequired();
            e.Property(x => x.AmountMinor).HasColumnName("amount_minor");
            e.Property(x => x.Reason).HasColumnName("reason").IsRequired().HasMaxLength(300);
            e.Property(x => x.ApprovedBy).HasColumnName("approved_by").IsRequired();
            e.Property(x => x.CreatedBy).HasColumnName("created_by").IsRequired();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => x.PaymentId);
        });

        modelBuilder.Entity<PaymentAllocation>(e =>
        {
            e.ToTable("payment_allocations", t => t.HasCheckConstraint("ck_alloc_nonzero", "amount_minor <> 0"));
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.PaymentId).HasColumnName("payment_id").IsRequired();
            e.Property(x => x.InvoiceId).HasColumnName("invoice_id").IsRequired();
            e.Property(x => x.AmountMinor).HasColumnName("amount_minor");
            e.Property(x => x.RefundId).HasColumnName("refund_id");
            e.Property(x => x.Reason).HasColumnName("reason").HasMaxLength(300);
            e.Property(x => x.CreatedBy).HasColumnName("created_by").IsRequired();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => x.PaymentId);
            e.HasIndex(x => x.InvoiceId);
        });

        modelBuilder.Entity<Attendance>(e =>
        {
            e.ToTable("attendance");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.MemberId).HasColumnName("member_id").IsRequired();
            e.Property(x => x.CheckedInAt).HasColumnName("checked_in_at");
            e.Property(x => x.GymDay).HasColumnName("gym_day");
            e.Property(x => x.Source).HasColumnName("source").IsRequired().HasMaxLength(32);
            e.Property(x => x.RecordedBy).HasColumnName("recorded_by").IsRequired();
            e.Property(x => x.OverrideReason).HasColumnName("override_reason").HasMaxLength(300);
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => new { x.BranchId, x.GymDay });
            e.HasIndex(x => new { x.MemberId, x.CheckedInAt });
        });

        modelBuilder.Entity<GymClass>(e =>
        {
            e.ToTable("classes", t =>
            {
                t.HasCheckConstraint("ck_classes_dates", "ends_at > starts_at");
                t.HasCheckConstraint("ck_classes_cap", "capacity > 0");
                t.HasCheckConstraint("ck_classes_delivery_mode", "delivery_mode IN ('in_person', 'google_meet', 'zoom', 'hybrid')");
            });
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.Name).HasColumnName("name").IsRequired().HasMaxLength(200);
            e.Property(x => x.TrainerId).HasColumnName("trainer_id");
            e.Property(x => x.StartsAt).HasColumnName("starts_at");
            e.Property(x => x.EndsAt).HasColumnName("ends_at");
            e.Property(x => x.Capacity).HasColumnName("capacity");
            e.Property(x => x.DeliveryMode).HasColumnName("delivery_mode").IsRequired().HasMaxLength(32).HasDefaultValue("in_person");
            e.Property(x => x.MeetingUrl).HasColumnName("meeting_url").HasMaxLength(500);
            e.Property(x => x.Location).HasColumnName("location").HasMaxLength(200);
            e.Property(x => x.Status).HasColumnName("status").IsRequired().HasMaxLength(32);
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.Property(x => x.CreatedBy).HasColumnName("created_by").IsRequired();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => new { x.BranchId, x.StartsAt });
        });

        modelBuilder.Entity<Booking>(e =>
        {
            e.ToTable("bookings");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.ClassId).HasColumnName("class_id").IsRequired();
            e.Property(x => x.MemberId).HasColumnName("member_id").IsRequired();
            e.Property(x => x.Status).HasColumnName("status").IsRequired().HasMaxLength(32);
            e.Property(x => x.WaitlistSeq).HasColumnName("waitlist_seq");
            e.Property(x => x.SkipReason).HasColumnName("skip_reason").HasMaxLength(300);
            e.Property(x => x.LateCancel).HasColumnName("late_cancel");
            e.Property(x => x.CreatedBy).HasColumnName("created_by").IsRequired();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.CancelledAt).HasColumnName("cancelled_at");
            e.HasIndex(x => new { x.ClassId, x.MemberId })
                .IsUnique()
                .HasFilter("status IN ('booked', 'waitlisted')");
            e.HasIndex(x => new { x.ClassId, x.WaitlistSeq })
                .IsUnique()
                .HasFilter("status = 'waitlisted'");
            e.HasIndex(x => new { x.ClassId, x.Status });
        });

        modelBuilder.Entity<AuditEvent>(e =>
        {
            e.ToTable("audit_events");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.OccurredAt).HasColumnName("occurred_at");
            e.Property(x => x.ActorUserId).HasColumnName("actor_user_id");
            e.Property(x => x.ActorRole).HasColumnName("actor_role").IsRequired().HasMaxLength(32);
            e.Property(x => x.Action).HasColumnName("action").IsRequired().HasMaxLength(100);
            e.Property(x => x.EntityType).HasColumnName("entity_type").IsRequired().HasMaxLength(64);
            e.Property(x => x.EntityId).HasColumnName("entity_id").IsRequired().HasMaxLength(128);
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.MetadataJson).HasColumnName("metadata").HasColumnType("jsonb");
            e.Property(x => x.RequestId).HasColumnName("request_id").HasMaxLength(128);
            e.Property(x => x.IpAddress).HasColumnName("ip_address").HasMaxLength(64);
            e.HasIndex(x => new { x.BranchId, x.OccurredAt });
        });

        modelBuilder.Entity<IdempotencyRecord>(e =>
        {
            e.ToTable("idempotency_records");
            e.HasKey(x => new { x.BranchId, x.UserId, x.Key });
            e.Property(x => x.BranchId).HasColumnName("branch_id");
            e.Property(x => x.UserId).HasColumnName("user_id");
            e.Property(x => x.Key).HasColumnName("key").HasMaxLength(128);
            e.Property(x => x.RequestHash).HasColumnName("request_hash").IsRequired().HasMaxLength(128);
            e.Property(x => x.Status).HasColumnName("status").IsRequired().HasMaxLength(32);
            e.Property(x => x.ResponseStatus).HasColumnName("response_status");
            e.Property(x => x.ResponseBodyJson).HasColumnName("response_body").HasColumnType("jsonb");
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.ExpiresAt).HasColumnName("expires_at");
        });

        modelBuilder.Entity<Lead>(e =>
        {
            e.ToTable("leads");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.FirstName).HasColumnName("first_name").IsRequired().HasMaxLength(100);
            e.Property(x => x.LastName).HasColumnName("last_name").IsRequired().HasMaxLength(100);
            e.Property(x => x.Phone).HasColumnName("phone").IsRequired().HasMaxLength(32);
            e.Property(x => x.Email).HasColumnName("email").HasMaxLength(256);
            e.Property(x => x.Source).HasColumnName("source").IsRequired().HasMaxLength(64);
            e.Property(x => x.Stage).HasColumnName("stage").IsRequired().HasMaxLength(32);
            e.Property(x => x.TrialAt).HasColumnName("trial_at");
            e.Property(x => x.FollowUpOn).HasColumnName("follow_up_on");
            e.Property(x => x.OwnerUserId).HasColumnName("owner_user_id").IsRequired();
            e.Property(x => x.LostReason).HasColumnName("lost_reason").HasMaxLength(500);
            e.Property(x => x.ConvertedMemberId).HasColumnName("converted_member_id");
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => x.ConvertedMemberId).IsUnique().HasFilter("converted_member_id IS NOT NULL");
            e.HasIndex(x => new { x.BranchId, x.Stage });
        });

        modelBuilder.Entity<LeadActivity>(e =>
        {
            e.ToTable("lead_activities");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.LeadId).HasColumnName("lead_id").IsRequired();
            e.Property(x => x.Type).HasColumnName("type").IsRequired().HasMaxLength(64);
            e.Property(x => x.Note).HasColumnName("note").HasMaxLength(1000);
            e.Property(x => x.OccurredAt).HasColumnName("occurred_at");
            e.Property(x => x.ActorUserId).HasColumnName("actor_user_id").IsRequired();
            e.HasIndex(x => new { x.BranchId, x.LeadId, x.OccurredAt });
        });

        modelBuilder.Entity<RenewalFollowUp>(e =>
        {
            e.ToTable("renewal_follow_ups");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.MembershipId).HasColumnName("membership_id").IsRequired();
            e.Property(x => x.Status).HasColumnName("status").IsRequired().HasMaxLength(32);
            e.Property(x => x.Outcome).HasColumnName("outcome").IsRequired().HasMaxLength(64);
            e.Property(x => x.Note).HasColumnName("note").HasMaxLength(1000);
            e.Property(x => x.FollowUpOn).HasColumnName("follow_up_on");
            e.Property(x => x.CreatedBy).HasColumnName("created_by").IsRequired();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.ClosedAt).HasColumnName("closed_at");
            e.HasIndex(x => x.MembershipId).IsUnique().HasFilter("status = 'open'");
        });

        modelBuilder.Entity<WorkoutPlan>(e =>
        {
            e.ToTable("workout_plans");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.MemberId).HasColumnName("member_id").IsRequired();
            e.Property(x => x.TrainerId).HasColumnName("trainer_id").IsRequired();
            e.Property(x => x.Title).HasColumnName("title").IsRequired().HasMaxLength(200);
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => new { x.BranchId, x.MemberId });
        });

        modelBuilder.Entity<WorkoutPlanVersion>(e =>
        {
            e.ToTable("workout_plan_versions");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.PlanId).HasColumnName("plan_id").IsRequired();
            e.Property(x => x.VersionNo).HasColumnName("version_no");
            e.Property(x => x.ContentJson).HasColumnName("content").HasColumnType("jsonb");
            e.Property(x => x.CreatedBy).HasColumnName("created_by").IsRequired();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.PublishedAt).HasColumnName("published_at");
            e.HasIndex(x => new { x.PlanId, x.VersionNo }).IsUnique();
        });

        modelBuilder.Entity<Consent>(e =>
        {
            e.ToTable("consents");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.MemberId).HasColumnName("member_id").IsRequired();
            e.Property(x => x.Purpose).HasColumnName("purpose").IsRequired().HasMaxLength(64);
            e.Property(x => x.GrantedAt).HasColumnName("granted_at");
            e.Property(x => x.WithdrawnAt).HasColumnName("withdrawn_at");
            e.Property(x => x.EvidenceNote).HasColumnName("evidence_note").IsRequired().HasMaxLength(500);
            e.Property(x => x.RecordedBy).HasColumnName("recorded_by").IsRequired();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => new { x.BranchId, x.MemberId, x.Purpose });
        });

        modelBuilder.Entity<Assessment>(e =>
        {
            e.ToTable("assessments");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.MemberId).HasColumnName("member_id").IsRequired();
            e.Property(x => x.AssessedOn).HasColumnName("assessed_on");
            e.Property(x => x.AssessorUserId).HasColumnName("assessor_user_id").IsRequired();
            e.Property(x => x.MeasuresJson).HasColumnName("measures").HasColumnType("jsonb");
            e.Property(x => x.Notes).HasColumnName("notes").HasMaxLength(2000);
            e.Property(x => x.ConsentId).HasColumnName("consent_id").IsRequired();
            e.Property(x => x.DeletedAt).HasColumnName("deleted_at");
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => new { x.BranchId, x.MemberId, x.AssessedOn });
        });

        modelBuilder.Entity<Expense>(e =>
        {
            e.ToTable("expenses", t => t.HasCheckConstraint("ck_expenses_nonzero", "amount_minor <> 0"));
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.Category).HasColumnName("category").IsRequired().HasMaxLength(100);
            e.Property(x => x.AmountMinor).HasColumnName("amount_minor");
            e.Property(x => x.Currency).HasColumnName("currency").IsRequired().HasMaxLength(3);
            e.Property(x => x.ExpenseDate).HasColumnName("expense_date");
            e.Property(x => x.Supplier).HasColumnName("supplier").IsRequired().HasMaxLength(200);
            e.Property(x => x.Reference).HasColumnName("reference").HasMaxLength(200);
            e.Property(x => x.ReversesExpenseId).HasColumnName("reverses_expense_id");
            e.Property(x => x.ReversalReason).HasColumnName("reversal_reason").HasMaxLength(500);
            e.Property(x => x.CreatedBy).HasColumnName("created_by").IsRequired();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => x.ReversesExpenseId).IsUnique().HasFilter("reverses_expense_id IS NOT NULL");
            e.HasIndex(x => new { x.BranchId, x.ExpenseDate });
        });

        modelBuilder.Entity<InventoryItem>(e =>
        {
            e.ToTable("inventory_items", t => t.HasCheckConstraint("ck_inventory_reorder_nonneg", "reorder_threshold >= 0"));
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.Name).HasColumnName("name").IsRequired().HasMaxLength(200);
            e.Property(x => x.Category).HasColumnName("category").IsRequired().HasMaxLength(100);
            e.Property(x => x.Unit).HasColumnName("unit").IsRequired().HasMaxLength(32);
            e.Property(x => x.ReorderThreshold).HasColumnName("reorder_threshold");
            e.Property(x => x.Supplier).HasColumnName("supplier").HasMaxLength(200);
            e.Property(x => x.UnitCostMinor).HasColumnName("unit_cost_minor");
            e.Property(x => x.Currency).HasColumnName("currency").IsRequired().HasMaxLength(3);
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => new { x.BranchId, x.Name });
        });

        modelBuilder.Entity<InventoryMovement>(e =>
        {
            e.ToTable("inventory_movements", t => t.HasCheckConstraint("ck_inventory_movements_nonzero", "delta <> 0"));
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.ItemId).HasColumnName("item_id").IsRequired();
            e.Property(x => x.Delta).HasColumnName("delta");
            e.Property(x => x.Reason).HasColumnName("reason").IsRequired().HasMaxLength(64);
            e.Property(x => x.Note).HasColumnName("note").HasMaxLength(500);
            e.Property(x => x.CreatedBy).HasColumnName("created_by").IsRequired();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => new { x.BranchId, x.ItemId, x.CreatedAt });
        });

        modelBuilder.Entity<Asset>(e =>
        {
            e.ToTable("assets");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.AssetTag).HasColumnName("asset_tag").IsRequired().HasMaxLength(64);
            e.Property(x => x.Name).HasColumnName("name").IsRequired().HasMaxLength(200);
            e.Property(x => x.SerialNumber).HasColumnName("serial_number").HasMaxLength(128);
            e.Property(x => x.PurchaseDate).HasColumnName("purchase_date");
            e.Property(x => x.WarrantyUntil).HasColumnName("warranty_until");
            e.Property(x => x.Location).HasColumnName("location").HasMaxLength(200);
            e.Property(x => x.Status).HasColumnName("status").IsRequired().HasMaxLength(32);
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => new { x.BranchId, x.AssetTag }).IsUnique();
        });

        modelBuilder.Entity<MaintenanceTask>(e =>
        {
            e.ToTable("maintenance_tasks");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.AssetId).HasColumnName("asset_id").IsRequired();
            e.Property(x => x.Description).HasColumnName("description").IsRequired().HasMaxLength(500);
            e.Property(x => x.DueOn).HasColumnName("due_on");
            e.Property(x => x.Status).HasColumnName("status").IsRequired().HasMaxLength(32);
            e.Property(x => x.AssigneeUserId).HasColumnName("assignee_user_id");
            e.Property(x => x.CompletedAt).HasColumnName("completed_at");
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.Property(x => x.CreatedBy).HasColumnName("created_by").IsRequired();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => new { x.BranchId, x.Status, x.DueOn });
        });

        modelBuilder.Entity<Announcement>(e =>
        {
            e.ToTable("announcements");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.Title).HasColumnName("title").IsRequired().HasMaxLength(200);
            e.Property(x => x.Body).HasColumnName("body").IsRequired().HasMaxLength(4000);
            e.Property(x => x.Audience).HasColumnName("audience").IsRequired().HasMaxLength(32);
            e.Property(x => x.PublishAt).HasColumnName("publish_at");
            e.Property(x => x.ExpiresAt).HasColumnName("expires_at");
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.Property(x => x.CreatedBy).HasColumnName("created_by").IsRequired();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => new { x.BranchId, x.PublishAt });
        });

        modelBuilder.Entity<ReconciliationIncident>(e =>
        {
            e.ToTable("reconciliation_incidents");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.DetectedAt).HasColumnName("detected_at");
            e.Property(x => x.Category).HasColumnName("category").IsRequired().HasMaxLength(64);
            e.Property(x => x.EntityType).HasColumnName("entity_type").IsRequired().HasMaxLength(64);
            e.Property(x => x.EntityId).HasColumnName("entity_id").IsRequired().HasMaxLength(128);
            e.Property(x => x.DetailsJson).HasColumnName("details").HasColumnType("jsonb");
            e.Property(x => x.Status).HasColumnName("status").IsRequired().HasMaxLength(32);
            e.Property(x => x.ResolvedBy).HasColumnName("resolved_by");
            e.Property(x => x.ResolvedAt).HasColumnName("resolved_at");
            e.Property(x => x.ResolutionNote).HasColumnName("resolution_note").HasMaxLength(1000);
            e.HasIndex(x => new { x.BranchId, x.Status });
        });

        modelBuilder.Entity<ImportPreview>(e =>
        {
            e.ToTable("import_previews");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.CreatedBy).HasColumnName("created_by").IsRequired();
            e.Property(x => x.FileHash).HasColumnName("file_hash").IsRequired().HasMaxLength(128);
            e.Property(x => x.TotalRows).HasColumnName("total_rows");
            e.Property(x => x.ValidRowCount).HasColumnName("valid_row_count");
            e.Property(x => x.ParsedRowsJson).HasColumnName("parsed_rows").HasColumnType("jsonb");
            e.Property(x => x.ErrorsJson).HasColumnName("errors").HasColumnType("jsonb");
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.ExpiresAt).HasColumnName("expires_at");
            e.Property(x => x.AppliedAt).HasColumnName("applied_at");
            e.HasIndex(x => new { x.BranchId, x.FileHash });
        });

        modelBuilder.Entity<ExportArtifact>(e =>
        {
            e.ToTable("export_artifacts");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.MemberId).HasColumnName("member_id").IsRequired();
            e.Property(x => x.TokenHash).HasColumnName("token_hash").IsRequired().HasMaxLength(128);
            e.Property(x => x.FilePath).HasColumnName("file_path").IsRequired().HasMaxLength(500);
            e.Property(x => x.ContentType).HasColumnName("content_type").IsRequired().HasMaxLength(64);
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.ExpiresAt).HasColumnName("expires_at");
            e.Property(x => x.DeletedAt).HasColumnName("deleted_at");
            e.HasIndex(x => x.TokenHash).IsUnique();
        });

        modelBuilder.Entity<LegalHold>(e =>
        {
            e.ToTable("legal_holds");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.BranchId).HasColumnName("branch_id").IsRequired();
            e.Property(x => x.MemberId).HasColumnName("member_id").IsRequired();
            e.Property(x => x.Reason).HasColumnName("reason").IsRequired().HasMaxLength(500);
            e.Property(x => x.Active).HasColumnName("active");
            e.Property(x => x.CreatedBy).HasColumnName("created_by").IsRequired();
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => new { x.BranchId, x.MemberId, x.Active });
        });

        modelBuilder.Entity<MfaCredential>(e =>
        {
            e.ToTable("mfa_credentials");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.UserId).HasColumnName("user_id").IsRequired();
            e.Property(x => x.SecretBase32).HasColumnName("secret_base32").IsRequired().HasMaxLength(128);
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.VerifiedAt).HasColumnName("verified_at");
            e.HasIndex(x => x.UserId).IsUnique();
        });

        modelBuilder.Entity<MfaRecoveryCode>(e =>
        {
            e.ToTable("mfa_recovery_codes");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.UserId).HasColumnName("user_id").IsRequired();
            e.Property(x => x.CodeHash).HasColumnName("code_hash").IsRequired().HasMaxLength(128);
            e.Property(x => x.UsedAt).HasColumnName("used_at");
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => new { x.UserId, x.UsedAt });
        });

        modelBuilder.Entity<MfaChallenge>(e =>
        {
            e.ToTable("mfa_challenges");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.UserId).HasColumnName("user_id").IsRequired();
            e.Property(x => x.TokenHash).HasColumnName("token_hash").IsRequired().HasMaxLength(128);
            e.Property(x => x.ExpiresAt).HasColumnName("expires_at");
            e.Property(x => x.ConsumedAt).HasColumnName("consumed_at");
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.HasIndex(x => x.TokenHash).IsUnique();
        });
    }
}
