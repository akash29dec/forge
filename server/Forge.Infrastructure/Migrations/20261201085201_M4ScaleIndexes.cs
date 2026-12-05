using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Forge.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class M4ScaleIndexes : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateIndex(
                name: "IX_members_branch_id_created_at_id",
                table: "members",
                columns: new[] { "branch_id", "created_at", "id" });

            migrationBuilder.CreateIndex(
                name: "IX_members_email",
                table: "members",
                column: "email")
                .Annotation("Npgsql:IndexMethod", "gin")
                .Annotation("Npgsql:IndexOperators", new[] { "gin_trgm_ops" });

            migrationBuilder.CreateIndex(
                name: "IX_members_first_name",
                table: "members",
                column: "first_name")
                .Annotation("Npgsql:IndexMethod", "gin")
                .Annotation("Npgsql:IndexOperators", new[] { "gin_trgm_ops" });

            migrationBuilder.CreateIndex(
                name: "IX_members_last_name",
                table: "members",
                column: "last_name")
                .Annotation("Npgsql:IndexMethod", "gin")
                .Annotation("Npgsql:IndexOperators", new[] { "gin_trgm_ops" });

            migrationBuilder.CreateIndex(
                name: "IX_members_member_code",
                table: "members",
                column: "member_code")
                .Annotation("Npgsql:IndexMethod", "gin")
                .Annotation("Npgsql:IndexOperators", new[] { "gin_trgm_ops" });

            migrationBuilder.CreateIndex(
                name: "IX_members_phone",
                table: "members",
                column: "phone")
                .Annotation("Npgsql:IndexMethod", "gin")
                .Annotation("Npgsql:IndexOperators", new[] { "gin_trgm_ops" });

            migrationBuilder.CreateIndex(
                name: "IX_invoices_branch_id_member_id_status",
                table: "invoices",
                columns: new[] { "branch_id", "member_id", "status" });

            migrationBuilder.CreateIndex(
                name: "IX_bookings_class_id_status",
                table: "bookings",
                columns: new[] { "class_id", "status" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_members_branch_id_created_at_id",
                table: "members");

            migrationBuilder.DropIndex(
                name: "IX_members_email",
                table: "members");

            migrationBuilder.DropIndex(
                name: "IX_members_first_name",
                table: "members");

            migrationBuilder.DropIndex(
                name: "IX_members_last_name",
                table: "members");

            migrationBuilder.DropIndex(
                name: "IX_members_member_code",
                table: "members");

            migrationBuilder.DropIndex(
                name: "IX_members_phone",
                table: "members");

            migrationBuilder.DropIndex(
                name: "IX_invoices_branch_id_member_id_status",
                table: "invoices");

            migrationBuilder.DropIndex(
                name: "IX_bookings_class_id_status",
                table: "bookings");
        }
    }
}
