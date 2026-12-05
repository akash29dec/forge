# Forge

Gym business-management web application built on **Next.js 16 App Router (TypeScript)**, **ASP.NET Core 10 Web API (C#)**, and **PostgreSQL 18**.

> **Governing Specification:** [docs/FORGE_SPEC.md](file:///d:/AI_Projects/Forge-Project/docs/FORGE_SPEC.md) (v1.4)

---

## 1. Prerequisites (`Part 1 section A26.1`)

- **Node.js 24 LTS** (pinned in `.nvmrc` and `package.json` `engines`)
- **.NET 10 SDK** (pinned in `global.json`)
- **Docker Desktop / Engine with Compose** (runs PostgreSQL 18 and Testcontainers)
- **Git**

### Installing Missing Runtimes on Native Windows

```powershell
# 1. .NET 10 SDK
winget install --id Microsoft.DotNet.SDK.10 --exact --source winget --accept-package-agreements --accept-source-agreements

# 2. Docker Desktop (includes Docker Compose; PostgreSQL 18 runs in Docker)
winget install --id Docker.DockerDesktop --exact --source winget --accept-package-agreements --accept-source-agreements

# 3. Git
winget install --id Git.Git --exact --source winget --accept-package-agreements --accept-source-agreements

# 4. Node.js 24 LTS via NVM for Windows (recommended when Node 26 is installed)
winget install --id CoreyButler.NVMforWindows --exact --source winget --accept-package-agreements --accept-source-agreements
# Open a new elevated/user terminal after nvm install:
nvm install 24
nvm use 24
```

*(Optional WSL 2 setup if preferred: `wsl --install` followed by Docker Desktop WSL 2 backend integration.)*

---

## 2. Quick Start (1 Command)

From the repository root (`d:\AI_Projects\Forge-Project`):

- **Full Server Mode (PostgreSQL 18 + API + Web):**
  ```powershell
  npm.cmd run start:server
  ```
  *(Automatically starts Docker PostgreSQL 18, runs EF Core migrations, starts `Forge.Api` on `:5000`, prints the `[FORGE SETUP]` token if needed, and starts Next.js on `http://localhost:3000`. Press `Ctrl+C` to stop.)*

- **Demo Mode (Browser-Only, No Database Needed):**
  ```powershell
  npm.cmd run start:demo
  ```
  Then open `http://localhost:3000/overview`.

- **Stop the local PostgreSQL container:**
  ```powershell
  npm.cmd run stop
  ```

### Manual Local Setup (Alternative)

1. Copy `.env.example` to `.env` (and `client/.env.local` if needed) and replace all `REPLACE_LOCALLY` placeholders with strong local credentials. Never commit populated `.env` files.
2. Start PostgreSQL 18 (provisions `forge_migrator` and `forge_app` roles):
   ```powershell
   docker compose -f deploy/docker-compose.yml --env-file .env up -d
   ```
3. Apply EF Core migrations as `forge_migrator` (uses `FORGE_MIGRATOR_PASSWORD` / `ConnectionStrings__MigrationConnection`):
   ```powershell
   dotnet ef database update --project server/Forge.Infrastructure --startup-project server/Forge.Api
   ```
4. Start the backend API (`http://localhost:5000`, `OV-01`):
   ```powershell
   dotnet run --project server/Forge.Api
   ```
5. Install frontend dependencies and start Next.js (`http://localhost:3000`, `OV-01`):
   ```powershell
   cd client
   npm ci
   npm run dev
   ```

---

## 3. Verification & Test Commands

```powershell
# Frontend checks
cd client
npm run lint
npm run typecheck
npm run test
npm run build

# Backend build & tests (disposable PostgreSQL via Testcontainers)
dotnet build server/Forge.sln
dotnet test server/tests/Forge.Domain.Tests
dotnet test server/tests/Forge.Api.Tests
dotnet test server/tests/Forge.Database.Tests
```

---

## 4. Project Documentation

- [docs/FORGE_SPEC.md](file:///d:/AI_Projects/Forge-Project/docs/FORGE_SPEC.md) — Complete specification (v1.4)
- [docs/ARCHITECTURE.md](file:///d:/AI_Projects/Forge-Project/docs/ARCHITECTURE.md) — Architecture, stack pins, and security boundaries
- [docs/DECISIONS.md](file:///d:/AI_Projects/Forge-Project/docs/DECISIONS.md) — Engineering defaults, policy defaults, and critical guardrails
- [docs/ACCEPTANCE.md](file:///d:/AI_Projects/Forge-Project/docs/ACCEPTANCE.md) — Acceptance test index (`AC-001`–`AC-145`)
- [docs/STATUS.md](file:///d:/AI_Projects/Forge-Project/docs/STATUS.md) — Honest milestone status register
- [docs/PROJECT_IMPLEMENTATION_PLAN.md](file:///d:/AI_Projects/Forge-Project/docs/PROJECT_IMPLEMENTATION_PLAN.md) — M0–M5 roadmap
- [docs/REQUIREMENT_TRACEABILITY_MATRIX.md](file:///d:/AI_Projects/Forge-Project/docs/REQUIREMENT_TRACEABILITY_MATRIX.md) — Full 83 FR / 34 D / 145 AC traceability
- [docs/TECHNICAL_RISK_REGISTER.md](file:///d:/AI_Projects/Forge-Project/docs/TECHNICAL_RISK_REGISTER.md) — Risks & mitigations
