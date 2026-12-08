import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import type { Context } from "../api/context";

const authCookie = "forge_auth";

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

export function authAdmin() {
  return createClient(env("SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }).auth.admin;
}

export function authClient(context: Context) {
  const cookies = context.request.cookies.getAll();
  return createServerClient(env("SUPABASE_URL"), env("SUPABASE_PUBLISHABLE_KEY"), {
    cookieOptions: { name: authCookie, httpOnly: true, sameSite: "lax", path: "/" },
    cookies: {
      getAll: () => cookies,
      setAll(values) {
        for (const { name, value, options } of values) {
          const previous = cookies.find(cookie => cookie.name === name);
          if (previous) previous.value = value;
          else cookies.push({ name, value });
          context.cookie(name, value, value ? options.maxAge : 0);
        }
      },
    },
  }).auth;
}

export function passwordClient() {
  return createClient(env("SUPABASE_URL"), env("SUPABASE_PUBLISHABLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }).auth;
}
