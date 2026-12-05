$ErrorActionPreference = "Stop"
$env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")

$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$ContainerName = "forge_e2e_pg_m3"
$DbPort = 5499
$ApiPort = 5055
$WebPort = 3005
$SetupToken = "forge-e2e-setup-token-2026"

$ApiProc = $null
$WebProc = $null

try {
    Write-Host "1. Starting disposable PostgreSQL 18 container ($ContainerName on port $DbPort)..."
    $ErrorActionPreference = "Continue"
    docker rm -f forge_e2e_pg_m2 $ContainerName 2>$null | Out-Null
    $ErrorActionPreference = "Stop"
    docker run -d --name $ContainerName `
        -e POSTGRES_DB=forge `
        -e POSTGRES_USER=postgres `
        -e POSTGRES_PASSWORD=e2e_postgres_password `
        -p "127.0.0.1:${DbPort}:5432" `
        postgres:18.1-alpine | Out-Null

    $ready = $false
    $ErrorActionPreference = "Continue"
    for ($i = 0; $i -lt 30; $i++) {
        docker exec $ContainerName pg_isready -h 127.0.0.1 -U postgres -d forge 2>$null | Out-Null
        if ($LASTEXITCODE -eq 0) {
            Start-Sleep -Seconds 2
            docker exec $ContainerName pg_isready -h 127.0.0.1 -U postgres -d forge 2>$null | Out-Null
            if ($LASTEXITCODE -eq 0) { $ready = $true; break }
        }
        Start-Sleep -Seconds 1
    }
    $ErrorActionPreference = "Stop"
    if (-not $ready) { throw "PostgreSQL container failed to become ready." }

    Write-Host "2. Provisioning dual PostgreSQL roles (forge_migrator / forge_app) and extensions..."
    $initSql = @"
CREATE ROLE forge_migrator WITH LOGIN PASSWORD 'e2e_migrator_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE ROLE forge_app WITH LOGIN PASSWORD 'e2e_app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
ALTER SCHEMA public OWNER TO forge_migrator;
GRANT ALL ON SCHEMA public TO forge_migrator;
GRANT CONNECT ON DATABASE forge TO forge_app;
GRANT USAGE ON SCHEMA public TO forge_app;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
ALTER DEFAULT PRIVILEGES FOR ROLE forge_migrator IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO forge_app;
ALTER DEFAULT PRIVILEGES FOR ROLE forge_migrator IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO forge_app;
"@
    $initSql | docker exec -i $ContainerName psql -h 127.0.0.1 -v ON_ERROR_STOP=1 -U postgres -d forge | Out-Null

    Write-Host "3. Building Forge.Api (Release) & running EF Core migrations as forge_migrator..."
    dotnet build (Join-Path $Root "server\Forge.Api\Forge.Api.csproj") -c Release -m:1
    if ($LASTEXITCODE -ne 0) { throw "Forge.Api Release build failed." }

    $env:ConnectionStrings__MigrationConnection = "Host=127.0.0.1;Port=$DbPort;Database=forge;Username=forge_migrator;Password=e2e_migrator_password"
    dotnet ef database update `
        --no-build `
        --configuration Release `
        --project (Join-Path $Root "server\Forge.Infrastructure\Forge.Infrastructure.csproj") `
        --startup-project (Join-Path $Root "server\Forge.Api\Forge.Api.csproj") `
        -- --ConnectionStrings:DefaultConnection="$($env:ConnectionStrings__MigrationConnection)"
    if ($LASTEXITCODE -ne 0) { throw "EF migration failed." }

    Write-Host "4. Seeding deterministic one-time setup token..."
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($SetupToken)
    $hashBytes = $sha.ComputeHash($bytes)
    $hashHex = ([System.BitConverter]::ToString($hashBytes) -replace "-", "").ToLowerInvariant()
    $tokenSql = @"
INSERT INTO setup_tokens (id, token_hash, created_at, expires_at)
VALUES ('st_e2e_m3', '$hashHex', NOW(), NOW() + INTERVAL '2 hours');
"@
    $tokenSql | docker exec -i $ContainerName psql -v ON_ERROR_STOP=1 -U forge_migrator -d forge | Out-Null

    Write-Host "5. Launching Forge.Api (Development on http://127.0.0.1:$ApiPort) as forge_app..."

    $apiEnv = @{
        "ASPNETCORE_ENVIRONMENT" = "Development"
        "ASPNETCORE_URLS" = "http://127.0.0.1:$ApiPort"
        "ConnectionStrings__DefaultConnection" = "Host=127.0.0.1;Port=$DbPort;Database=forge;Username=forge_app;Password=e2e_app_password"
    }
    $apiStartInfo = New-Object System.Diagnostics.ProcessStartInfo
    $apiStartInfo.FileName = "dotnet"
    $apiStartInfo.Arguments = "run --no-build --configuration Release --project `"$(Join-Path $Root 'server\Forge.Api\Forge.Api.csproj')`""
    $apiStartInfo.WorkingDirectory = $Root
    $apiStartInfo.UseShellExecute = $false
    foreach ($k in $apiEnv.Keys) { $apiStartInfo.EnvironmentVariables[$k] = $apiEnv[$k] }
    $ApiProc = [System.Diagnostics.Process]::Start($apiStartInfo)

    $apiReady = $false
    for ($i = 0; $i -lt 45; $i++) {
        try {
            $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$ApiPort/api/v1/health" -UseBasicParsing -TimeoutSec 5
            if ($resp.StatusCode -eq 200) { $apiReady = $true; break }
        } catch {}
        Start-Sleep -Seconds 1
    }
    if (-not $apiReady) {
        $ErrorActionPreference = "Continue"
        docker ps -a --filter "name=$ContainerName"
        docker logs --tail 50 $ContainerName
        throw "Forge.Api did not become ready on port $ApiPort."
    }

    Write-Host "6. Building and launching Next.js (NEXT_PUBLIC_FORGE_MODE=server on http://127.0.0.1:$WebPort)..."
    Set-Location (Join-Path $Root "client")
    $env:NEXT_PUBLIC_FORGE_MODE = "server"
    $env:FORGE_INTERNAL_API_BASE_URL = "http://127.0.0.1:$ApiPort"
    $env:FORGE_NEXT_DIST_DIR = ".next-e2e"
    npm.cmd run lint
    if ($LASTEXITCODE -ne 0) { throw "ESLint failed." }
    npm.cmd run typecheck
    if ($LASTEXITCODE -ne 0) { throw "TypeScript check failed." }
    npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw "Next.js server build failed." }

    $webStartInfo = New-Object System.Diagnostics.ProcessStartInfo
    $webStartInfo.FileName = "node"
    $webStartInfo.Arguments = "node_modules\next\dist\bin\next start -p $WebPort -H 127.0.0.1"
    $webStartInfo.WorkingDirectory = (Join-Path $Root "client")
    $webStartInfo.UseShellExecute = $false
    $webStartInfo.EnvironmentVariables["NEXT_PUBLIC_FORGE_MODE"] = "server"
    $webStartInfo.EnvironmentVariables["FORGE_INTERNAL_API_BASE_URL"] = "http://127.0.0.1:$ApiPort"
    $webStartInfo.EnvironmentVariables["FORGE_NEXT_DIST_DIR"] = ".next-e2e"
    $WebProc = [System.Diagnostics.Process]::Start($webStartInfo)

    $webReady = $false
    for ($i = 0; $i -lt 30; $i++) {
        try {
            $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$WebPort/login" -UseBasicParsing -TimeoutSec 2
            if ($resp.StatusCode -eq 200) { $webReady = $true; break }
        } catch {}
        Start-Sleep -Seconds 1
    }
    if (-not $webReady) { throw "Next.js server did not become ready on port $WebPort." }

    Write-Host "7. Running Playwright M2 + M3 Server-Mode E2E & @axe-core/playwright suite..."
    $env:FORGE_E2E_SETUP_TOKEN = $SetupToken
    npx.cmd playwright test --config=playwright.m3.config.ts
    if ($LASTEXITCODE -ne 0) { throw "Playwright M2+M3 server-mode tests failed." }

    Write-Host "8. Running Demo-Mode Playwright regression..."
    $env:NEXT_PUBLIC_FORGE_MODE = "demo"
    $env:FORGE_DEMO_PORT = "3006"
    npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw "Demo build failed." }
    npx.cmd playwright test --config=playwright.config.ts
    if ($LASTEXITCODE -ne 0) { throw "Demo Playwright tests failed." }

    Write-Host "M3 Server + A11y + Demo regression PASSED!"
}
finally {
    if ($WebProc -and -not $WebProc.HasExited) {
        try { taskkill /PID $WebProc.Id /T /F 2>$null | Out-Null } catch {}
    }
    if ($ApiProc -and -not $ApiProc.HasExited) {
        try { taskkill /PID $ApiProc.Id /T /F 2>$null | Out-Null } catch {}
    }
    $ErrorActionPreference = "Continue"
    try { $ErrorActionPreference = "Continue"; docker rm -f $ContainerName 2>$null | Out-Null } catch {}
    $distE2e = Join-Path $Root "client\.next-e2e"
    if (Test-Path $distE2e) { try { Remove-Item -Recurse -Force $distE2e -ErrorAction SilentlyContinue } catch {} }
    $tsconfigPath = Join-Path $Root "client\tsconfig.json"
    if (Test-Path $tsconfigPath) {
        try {
            $rawTs = Get-Content $tsconfigPath -Raw
            $cleanedTs = $rawTs -replace ',\r?\n\s*"\.next-e2e/types/\*\*/\*\.ts"', '' -replace ',\r?\n\s*"\.next-e2e/dev/types/\*\*/\*\.ts"', ''
            if ($cleanedTs -ne $rawTs) { Set-Content -Path $tsconfigPath -Value $cleanedTs -NoNewline }
        } catch {}
    }
}
