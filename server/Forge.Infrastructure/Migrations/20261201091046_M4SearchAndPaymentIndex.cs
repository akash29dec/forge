using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Forge.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class M4SearchAndPaymentIndex : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "search_text",
                table: "members",
                type: "text",
                nullable: true,
                computedColumnSql: "first_name || ' ' || last_name || ' ' || member_code || ' ' || COALESCE(phone, '') || ' ' || COALESCE(email, '')",
                stored: true);

            migrationBuilder.CreateIndex(
                name: "IX_payments_branch_id_received_at",
                table: "payments",
                columns: new[] { "branch_id", "received_at" });

            migrationBuilder.CreateIndex(
                name: "IX_members_search_text",
                table: "members",
                column: "search_text")
                .Annotation("Npgsql:IndexMethod", "gin")
                .Annotation("Npgsql:IndexOperators", new[] { "gin_trgm_ops" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_payments_branch_id_received_at",
                table: "payments");

            migrationBuilder.DropIndex(
                name: "IX_members_search_text",
                table: "members");

            migrationBuilder.DropColumn(
                name: "search_text",
                table: "members");
        }
    }
}
