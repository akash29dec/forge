$ErrorActionPreference = "Stop"
$Root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
Set-Location $Root

$envFile = Join-Path $Root ".env"
if (-not (Test-Path $envFile)) {
    throw "Missing .env file at $envFile. Copy .env.example to .env first."
}

& (Join-Path $Root "scripts\dev\import-env.ps1") -EnvFilePath $envFile

Write-Host "Ensuring PostgreSQL 18 (forge-postgres-dev) is running..."
docker compose -f deploy/docker-compose.yml --env-file .env up -d
if ($LASTEXITCODE -ne 0) { throw "Failed to start PostgreSQL container." }

Write-Host "Waiting for PostgreSQL readiness..."
for ($i = 0; $i -lt 30; $i++) {
    docker exec forge-postgres-dev pg_isready -h 127.0.0.1 -U postgres | Out-Null
    if ($LASTEXITCODE -eq 0) { break }
    Start-Sleep -Seconds 1
}

Write-Host "Applying EF Core migrations as forge_migrator..."
dotnet ef database update `
    --project server/Forge.Infrastructure `
    --startup-project server/Forge.Api `
    -- --ConnectionStrings:DefaultConnection="$($env:ConnectionStrings__MigrationConnection)"
if ($LASTEXITCODE -ne 0) { throw "EF Core database migration failed." }

Write-Host "Starting Forge.Api on http://127.0.0.1:5000 ..."
$env:ASPNETCORE_ENVIRONMENT = "Development"
$env:ASPNETCORE_URLS = "http://127.0.0.1:5000"
dotnet run --project server/Forge.Api
