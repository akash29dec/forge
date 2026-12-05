param(
    [Parameter(Mandatory = $true)]
    [string]$EnvFilePath
)

Get-Content $EnvFilePath | Where-Object { $_ -and $_ -notmatch '^\s*(#|$)' } | ForEach-Object {
    $parts = $_ -split '=', 2
    if ($parts.Length -eq 2) {
        $k = $parts[0].Trim()
        $v = $parts[1].Trim().Trim('"').Trim("'")
        if (-not [string]::IsNullOrWhiteSpace($k)) {
            [Environment]::SetEnvironmentVariable($k, $v, "Process")
        }
    }
}

$pgHost = if ($env:POSTGRES_HOST) { $env:POSTGRES_HOST } else { "127.0.0.1" }
$pgPort = if ($env:POSTGRES_PORT) { $env:POSTGRES_PORT } else { "5432" }
$pgDb = if ($env:POSTGRES_DB) { $env:POSTGRES_DB } else { "forge" }

if ([string]::IsNullOrWhiteSpace($env:ConnectionStrings__DefaultConnection) -and $env:FORGE_APP_PASSWORD) {
    $env:ConnectionStrings__DefaultConnection = "Host=$pgHost;Port=$pgPort;Database=$pgDb;Username=forge_app;Password=$($env:FORGE_APP_PASSWORD)"
}

if ([string]::IsNullOrWhiteSpace($env:ConnectionStrings__MigrationConnection) -and $env:FORGE_MIGRATOR_PASSWORD) {
    $env:ConnectionStrings__MigrationConnection = "Host=$pgHost;Port=$pgPort;Database=$pgDb;Username=forge_migrator;Password=$($env:FORGE_MIGRATOR_PASSWORD)"
}
