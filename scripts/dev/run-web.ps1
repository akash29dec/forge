$ErrorActionPreference = "Stop"
$Root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
Set-Location (Join-Path $Root "client")

$env:NEXT_PUBLIC_FORGE_MODE = "server"
$env:FORGE_INTERNAL_API_BASE_URL = "http://127.0.0.1:5000"

Write-Host "Building Next.js production web client (server mode)..."
npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw "Next.js build failed." }

Write-Host "Starting Next.js web server on http://127.0.0.1:3000 ..."
npm.cmd run start
