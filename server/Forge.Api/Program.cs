using System.Diagnostics;
using System.Text.Json.Serialization;
using Forge.Api.Endpoints;
using Forge.Api.Infrastructure;
using Forge.Application.Abstractions;
using Forge.Application.Security;
using Forge.Domain.Security;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Time;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;
using Scalar.AspNetCore;

var builder = WebApplication.CreateBuilder(args);

builder.Services.ConfigureHttpJsonOptions(options =>
{
    options.SerializerOptions.UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow;
});
builder.Services.Configure<RouteHandlerOptions>(options =>
{
    options.ThrowOnBadRequest = true;
});

builder.Services.AddSingleton<IAppClock, NodaTimeAppClock>();
builder.Services.AddScoped<ICurrentSessionContext, CurrentSessionContext>();

var defaultConnection = ForgeConnectionStrings.ResolveAppConnection(builder.Configuration);

builder.Services.AddDbContext<ForgeDbContext>(options =>
    options.UseNpgsql(defaultConnection, npgsql =>
    {
        npgsql.UseNodaTime();
        npgsql.MigrationsAssembly(typeof(ForgeDbContext).Assembly.FullName);
    }));

var useEphemeralKeys = builder.Environment.IsEnvironment("Testing")
    && builder.Configuration.GetValue<bool>("Forge:UseEphemeralDataProtectionInTests");

if (!useEphemeralKeys)
{
    builder.Services.AddDataProtection()
        .SetApplicationName("Forge")
        .PersistKeysToDbContext<ForgeDbContext>();
}
else
{
    builder.Services.AddDataProtection()
        .SetApplicationName("Forge")
        .UseEphemeralDataProtectionProvider();
}

builder.Services.AddAntiforgery(options =>
{
    options.HeaderName = "X-CSRF-TOKEN";
    options.Cookie.Name = "forge.antiforgery";
    options.Cookie.HttpOnly = true;
    options.Cookie.Path = "/";
    options.Cookie.SameSite = SameSiteMode.Lax;
    options.Cookie.SecurePolicy = builder.Environment.IsDevelopment() || builder.Environment.IsEnvironment("Testing")
        ? CookieSecurePolicy.SameAsRequest
        : CookieSecurePolicy.Always;
});

builder.Services.AddExceptionHandler<GlobalExceptionHandler>();
builder.Services.AddProblemDetails(options =>
{
    options.CustomizeProblemDetails = context =>
    {
        var traceId = Activity.Current?.Id ?? context.HttpContext.TraceIdentifier;
        context.ProblemDetails.Extensions["traceId"] = traceId;
    };
});

builder.Services.AddAuthentication(ForgeSessionAuthHandler.SchemeName)
    .AddScheme<AuthenticationSchemeOptions, ForgeSessionAuthHandler>(ForgeSessionAuthHandler.SchemeName, _ => { });

builder.Services.AddAuthorization(options =>
{
    options.AddPolicy(AuthorizationPolicyNames.Authenticated, policy => policy.RequireAuthenticatedUser());
    options.AddPolicy(AuthorizationPolicyNames.OwnerOnly, policy => policy.RequireRole(RoleNames.Owner));
    options.AddPolicy(AuthorizationPolicyNames.OwnerOrManager, policy => policy.RequireRole(RoleNames.Owner, RoleNames.Manager));
    options.AddPolicy(AuthorizationPolicyNames.FrontDeskStaff, policy => policy.RequireRole(RoleNames.Owner, RoleNames.Manager, RoleNames.Reception));
    options.AddPolicy(AuthorizationPolicyNames.StaffAll, policy => policy.RequireRole(RoleNames.Owner, RoleNames.Manager, RoleNames.Reception, RoleNames.Trainer));
    options.AddPolicy(AuthorizationPolicyNames.PortalUser, policy => policy.RequireRole(RoleNames.Member, RoleNames.Trainer));
});

builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
});

if (!builder.Environment.IsEnvironment("Testing"))
{
    builder.Services.AddHostedService<SetupTokenStartupService>();
    builder.Services.AddHostedService<LifecycleBackgroundWorker>();
}

builder.Services.AddOpenApi();
builder.Services.AddOpenTelemetry()
    .ConfigureResource(resource => resource.AddService("Forge.Api"))
    .WithTracing(tracing => tracing
        .AddAspNetCoreInstrumentation()
        .AddHttpClientInstrumentation());

var app = builder.Build();

app.UseForwardedHeaders();
app.UseExceptionHandler();
app.UseStatusCodePages();

if (app.Environment.IsDevelopment() || app.Environment.IsEnvironment("Testing"))
{
    app.MapOpenApi().AllowAnonymous();
}
if (app.Environment.IsDevelopment())
{
    app.MapScalarApiReference().AllowAnonymous();
}

app.UseMiddleware<LoginRateLimitMiddleware>();
app.UseAuthentication();
app.UseMiddleware<MustChangePasswordMiddleware>();
app.UseMiddleware<CsrfValidationMiddleware>();
app.UseAntiforgery();
app.UseAuthorization();

app.MapHealthEndpoints();
app.MapSetupAndAuthEndpoints();
app.MapMfaEndpoints();
app.MapSettingsAndUsersEndpoints();
app.MapMembersEndpoints();
app.MapTrainersAndPlansEndpoints();
app.MapEnrollmentsAndLifecycleEndpoints();
app.MapBillingEndpoints();
app.MapAttendanceAndClassesEndpoints();
app.MapRenewalsAndLeadsEndpoints();
app.MapHealthTrainingEndpoints();
app.MapBackOfficeOperationsEndpoints();
app.MapInsightsReportsImportRetentionEndpoints();
app.MapPortalEndpoints();

app.Run();

public partial class Program;
