FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src

COPY server/Forge.sln server/
COPY server/Forge.Domain/Forge.Domain.csproj server/Forge.Domain/
COPY server/Forge.Application/Forge.Application.csproj server/Forge.Application/
COPY server/Forge.Infrastructure/Forge.Infrastructure.csproj server/Forge.Infrastructure/
COPY server/Forge.Api/Forge.Api.csproj server/Forge.Api/
RUN dotnet restore server/Forge.Api/Forge.Api.csproj

COPY server/ server/
RUN dotnet publish server/Forge.Api/Forge.Api.csproj -c Release -o /app/publish --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
WORKDIR /app
RUN useradd --create-home --shell /bin/false forge && chown forge:forge /app
USER forge

COPY --from=build /app/publish .
ENV ASPNETCORE_URLS=http://0.0.0.0:5000
EXPOSE 5000
ENTRYPOINT ["dotnet", "Forge.Api.dll"]
