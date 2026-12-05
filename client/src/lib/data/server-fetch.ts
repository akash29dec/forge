import "server-only";
import { cookies } from "next/headers";

/**
 * Server-only helper for authenticated read-only Server Component fetches (Part 1 A3.1, A3.6).
 * - Uses FORGE_INTERNAL_API_BASE_URL (never NEXT_PUBLIC_*).
 * - Enforces explicit `cache: "no-store"` so private user/branch payloads are never shared-cached.
 * - Forwards only the session cookie; never forwards arbitrary secrets or mutates business state.
 */
export async function serverApiGet<T>(path: string): Promise<T | null> {
  const baseUrl = process.env.FORGE_INTERNAL_API_BASE_URL ?? "http://localhost:5000";
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get("forge_session");

  const headers: HeadersInit = {
    Accept: "application/json",
  };

  if (sessionCookie) {
    headers["Cookie"] = `${sessionCookie.name}=${sessionCookie.value}`;
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method: "GET",
    headers,
    cache: "no-store",
  });

  if (response.status === 401 || response.status === 403 || response.status === 404) {
    return null;
  }

  if (!response.ok) {
    throw new Error(`Internal API read failed (${response.status}) for ${path}`);
  }

  return (await response.json()) as T;
}
