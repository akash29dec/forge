using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace Forge.Infrastructure.Persistence;

/// <summary>
/// Design-time factory for EF Core tooling. Always uses MigrationConnection (forge_migrator).
/// </summary>
public sealed class ForgeDbContextFactory : IDesignTimeDbContextFactory<ForgeDbContext>
{
    public ForgeDbContext CreateDbContext(string[] args)
    {
        var connectionString = ForgeConnectionStrings.ResolveMigrationConnection();

        var optionsBuilder = new DbContextOptionsBuilder<ForgeDbContext>();
        optionsBuilder.UseNpgsql(connectionString, npgsql =>
        {
            npgsql.UseNodaTime();
            npgsql.MigrationsAssembly(typeof(ForgeDbContext).Assembly.FullName);
        });

        return new ForgeDbContext(optionsBuilder.Options);
    }
}
