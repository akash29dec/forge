import type { NextConfig } from "next";

const internalApiBaseUrl = process.env.FORGE_INTERNAL_API_BASE_URL ?? "http://localhost:5000";

const nextConfig: NextConfig = {
  ...(process.env.FORGE_NEXT_DIST_DIR ? { distDir: process.env.FORGE_NEXT_DIST_DIR } : {}),
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  reactStrictMode: true,
  poweredByHeader: false,
  async rewrites() {
    // In local development, forward same-origin /api/v1/* browser requests to ASP.NET Core (OV-01).
    // Keep /api/health handled locally by the Next.js web health Route Handler.
    return [
      {
        source: "/api/v1/:path*",
        destination: `${internalApiBaseUrl}/api/v1/:path*`,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        source: "/((?!_next/static|_next/image|icons|manifest\\.webmanifest|sw\\.js|offline).*)",
        headers: [
          { key: "Cache-Control", value: "no-store, no-cache, must-revalidate, private" },
          { key: "Pragma", value: "no-cache" },
        ],
      },
    ];
  },
};

export default nextConfig;
