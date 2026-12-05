using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Forge.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddClassDeliveryAndMeetingUrl : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "delivery_mode",
                table: "classes",
                type: "character varying(32)",
                maxLength: 32,
                nullable: false,
                defaultValue: "in_person");

            migrationBuilder.AddColumn<string>(
                name: "location",
                table: "classes",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "meeting_url",
                table: "classes",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.AddCheckConstraint(
                name: "ck_classes_delivery_mode",
                table: "classes",
                sql: "delivery_mode IN ('in_person', 'google_meet', 'zoom', 'hybrid')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_classes_delivery_mode",
                table: "classes");

            migrationBuilder.DropColumn(
                name: "delivery_mode",
                table: "classes");

            migrationBuilder.DropColumn(
                name: "location",
                table: "classes");

            migrationBuilder.DropColumn(
                name: "meeting_url",
                table: "classes");
        }
    }
}
