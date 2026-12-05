param(
    [ValidateSet("server", "demo")]
    [string]$Mode = "server"
)

$ErrorActionPreference = "Stop"
$env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")

$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$ClientDir = Join-Path $Root "client"
$ComposeFile = Join-Path $Root "deploy\docker-compose.yml"
$EnvFile = Join-Path $Root ".env"

function Clear-StaleNextCacheIfNeeded {
    param(
        [string]$ClientPath,
        [string]$TargetMode
    )

    $nextDir = Join-Path $ClientPath ".next"
    if (-not (Test-Path $nextDir)) {
        return
    }

    $modeFile = Join-Path $nextDir ".forge-mode"
    $prevMode = if (Test-Path $modeFile) { (Get-Content $modeFile -Raw).Trim() } else { "" }
    $hasProdArtifacts = (Test-Path (Join-Path $nextDir "BUILD_ID")) -or (Test-Path (Join-Path $nextDir "server"))

    if ($hasProdArtifacts -or ($prevMode -and $prevMode -ne $TargetMode)) {
        Write-Host "Cleaning stale Next.js cache..." -ForegroundColor Yellow
        Remove-Item -Recurse -Force $nextDir -ErrorAction SilentlyContinue
    }
}

function Set-NextModeMarker {
    param(
        [string]$ClientPath,
        [string]$TargetMode
    )

    $nextDir = Join-Path $ClientPath ".next"
    if (-not (Test-Path $nextDir)) {
        New-Item -ItemType Directory -Path $nextDir -Force | Out-Null
    }
    Set-Content -Path (Join-Path $nextDir ".forge-mode") -Value $TargetMode -Encoding ASCII
}

if (-not (Test-Path (Join-Path $ClientDir "node_modules"))) {
    Write-Host "Installing frontend dependencies (first run)..."
    Push-Location $ClientDir
    try {
        npm.cmd ci
        if ($LASTEXITCODE -ne 0) { throw "npm ci failed." }
    } finally {
        Pop-Location
    }
}

if ($Mode -eq "demo") {
    Clear-StaleNextCacheIfNeeded -ClientPath $ClientDir -TargetMode "demo"
    Set-NextModeMarker -ClientPath $ClientDir -TargetMode "demo"
    Write-Host ""
    Write-Host "Starting Forge in DEMO mode (no database required)..." -ForegroundColor Cyan
    Write-Host "Open: http://localhost:3000/overview" -ForegroundColor Green
    Write-Host ""
    $env:NEXT_PUBLIC_FORGE_MODE = "demo"
    Push-Location $ClientDir
    try {
        npm.cmd run dev
    } finally {
        Pop-Location
    }
    return
}

if (-not (Test-Path $EnvFile)) {
    Write-Host "Creating local .env with fresh generated dev credentials..." -ForegroundColor Yellow
    $pgPwd = [Guid]::NewGuid().ToString("N")
    $migPwd = [Guid]::NewGuid().ToString("N")
    $appPwd = [Guid]::NewGuid().ToString("N")
    $examplePath = Join-Path $Root ".env.example"
    if (-not (Test-Path $examplePath)) {
        throw "Missing both .env and .env.example at $Root."
    }
    $content = (Get-Content $examplePath -Raw) `
        -replace 'REPLACE_LOCALLY_POSTGRES_PASSWORD', $pgPwd `
        -replace 'REPLACE_LOCALLY_MIGRATOR_PASSWORD', $migPwd `
        -replace 'REPLACE_LOCALLY_APP_PASSWORD', $appPwd
    Set-Content -Path $EnvFile -Value $content -Encoding UTF8
}

& (Join-Path $Root "scripts\dev\import-env.ps1") -EnvFilePath $EnvFile

if (-not $env:ASPNETCORE_URLS) { $env:ASPNETCORE_URLS = "http://127.0.0.1:5000" }
if (-not $env:ASPNETCORE_ENVIRONMENT) { $env:ASPNETCORE_ENVIRONMENT = "Development" }
$env:NEXT_PUBLIC_FORGE_MODE = "server"
$env:FORGE_INTERNAL_API_BASE_URL = "http://127.0.0.1:5000"

Write-Host ""
Write-Host "1. Checking Docker Desktop..." -ForegroundColor Cyan
cmd /c "docker info >nul 2>&1"
if ($LASTEXITCODE -ne 0) {
    $dockerExe = "C:\Program Files\Docker\Docker\Docker Desktop.exe"
    if (Test-Path $dockerExe) {
        Write-Host "   Starting Docker Desktop..."
        Start-Process $dockerExe
        $ready = $false
        for ($i = 0; $i -lt 45; $i++) {
            Start-Sleep -Seconds 2
            cmd /c "docker ps >nul 2>&1"
            if ($LASTEXITCODE -eq 0) { $ready = $true; break }
        }
        if (-not $ready) { throw "Docker Desktop did not start in time." }
    } else {
        throw "Docker is not running. Start Docker Desktop and try again."
    }
}

Write-Host "2. Starting PostgreSQL 18 container..." -ForegroundColor Cyan
cmd /c "docker compose -f `"$ComposeFile`" --env-file `"$EnvFile`" up -d"
if ($LASTEXITCODE -ne 0) { throw "Failed to start PostgreSQL container." }

$pgUser = if ($env:POSTGRES_USER) { $env:POSTGRES_USER } else { "postgres" }
$pgDb = if ($env:POSTGRES_DB) { $env:POSTGRES_DB } else { "forge" }
$pgReady = $false
for ($i = 0; $i -lt 30; $i++) {
    cmd /c "docker exec forge-postgres-dev pg_isready -U $pgUser -d $pgDb >nul 2>&1"
    if ($LASTEXITCODE -eq 0) { $pgReady = $true; break }
    Start-Sleep -Seconds 1
}
if (-not $pgReady) { throw "PostgreSQL container failed to become ready." }

Write-Host "3. Building API and applying database migrations..." -ForegroundColor Cyan
cmd /c "dotnet ef --version >nul 2>&1"
if ($LASTEXITCODE -ne 0) {
    Write-Host "   Restoring local dotnet-ef tool..."
    dotnet tool restore
    if ($LASTEXITCODE -ne 0) { throw "dotnet tool restore failed." }
}

dotnet build (Join-Path $Root "server\Forge.Api\Forge.Api.csproj") --nologo -v q
if ($LASTEXITCODE -ne 0) { throw "API build failed." }

dotnet ef database update `
    --no-build `
    --project (Join-Path $Root "server\Forge.Infrastructure\Forge.Infrastructure.csproj") `
    --startup-project (Join-Path $Root "server\Forge.Api\Forge.Api.csproj") `
    -- --ConnectionStrings:DefaultConnection="$($env:ConnectionStrings__MigrationConnection)" | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Database migration failed." }

$ApiLogOut = Join-Path $env:TEMP "forge-api-dev.out.log"
$ApiLogErr = Join-Path $env:TEMP "forge-api-dev.err.log"
Remove-Item $ApiLogOut, $ApiLogErr -Force -ErrorAction SilentlyContinue

$ApiProc = $null
try {
    Write-Host "4. Starting Forge.Api on http://127.0.0.1:5000 ..." -ForegroundColor Cyan
    $ApiProc = Start-Process -FilePath "dotnet" `
        -ArgumentList "run --no-build --project `"$(Join-Path $Root 'server\Forge.Api\Forge.Api.csproj')`"" `
        -WorkingDirectory $Root `
        -RedirectStandardOutput $ApiLogOut `
        -RedirectStandardError $ApiLogErr `
        -PassThru `
        -NoNewWindow

    $apiReady = $false
    for ($i = 0; $i -lt 30; $i++) {
        try {
            $resp = Invoke-WebRequest -Uri "http://127.0.0.1:5000/api/v1/health" -UseBasicParsing -TimeoutSec 2
            if ($resp.StatusCode -eq 200) { $apiReady = $true; break }
        } catch {}
        Start-Sleep -Seconds 1
    }
    if (-not $apiReady) {
        if (Test-Path $ApiLogErr) { Get-Content $ApiLogErr | Write-Host }
        throw "Forge.Api failed to respond on http://127.0.0.1:5000/api/v1/health"
    }

    $setupStatus = Invoke-RestMethod -Uri "http://127.0.0.1:5000/api/v1/setup/status" -TimeoutSec 2
    Write-Host ""
    Write-Host "Forge Backend Ready! (http://127.0.0.1:5000)" -ForegroundColor Green
    if (-not $setupStatus.initialized) {
        Write-Host "First-run setup required -> open http://localhost:3000/setup" -ForegroundColor Yellow
        if (Test-Path $ApiLogOut) {
            Select-String -Path $ApiLogOut -Pattern '\[FORGE SETUP\]' | ForEach-Object {
                Write-Host $_.Line -ForegroundColor Yellow
            }
        }
    } else {
        Write-Host "Open http://localhost:3000/login" -ForegroundColor Green
    }

    Write-Host "5. Starting Next.js frontend on http://localhost:3000 (Ctrl+C to stop)..." -ForegroundColor Cyan
    Write-Host ""

    Clear-StaleNextCacheIfNeeded -ClientPath $ClientDir -TargetMode "server"
    Set-NextModeMarker -ClientPath $ClientDir -TargetMode "server"

    Push-Location $ClientDir
    try {
        npm.cmd run dev
    } finally {
        Pop-Location
    }
} finally {
    if ($ApiProc -and -not $ApiProc.HasExited) {
        Write-Host "Stopping Forge.Api..."
        taskkill /PID $ApiProc.Id /T /F 2>$null | Out-Null
    }
}
