import "server-only";
import { createHash } from "node:crypto";
import type { Context } from "../../api/context";
import { string } from "../../api/input";
import { conflict, invalid, Problem } from "../../api/problem";
import { signature } from "../../platform/crypto";
import { authAdmin } from "../../platform/supabase-auth";

export function validatePassword(raw: unknown): string {
  if (typeof raw !== "string" || raw.length < 12 || raw.length > 256 || raw.includes("\0")) {
    invalid("Password must be between 12 and 256 characters.");
  }
  const breached = ["123456789012", "password1234", "password12345", "qwertyuiop12", "letmein12345",
    "admin1234567", "welcome12345", "forgefitness1", "changeme1234", "iloveyou1234"];
  if (breached.includes(raw.toLowerCase())) invalid("Password appears in known breached-password lists. Choose a unique password.");
  return raw;
}

export function providerPassword(password: string): string {
  // Preserve long and multi-byte Forge passphrases across Supabase's bcrypt input boundary.
  const encodingPrefix = "forge-h:";
  if (Buffer.byteLength(password, "utf8") <= 72 && !password.startsWith(encodingPrefix)) return password;
  return `${encodingPrefix}${createHash("sha384").update(password).digest("base64url")}`;
}

export function normalizedEmail(value: unknown): string {
  const email = string(value, "email").toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid("Enter a valid email address.");
  return email;
}

export async function provisionAccount(context: Context, email: string, password: string, operation: string): Promise<string> {
  const admin = authAdmin();
  const { data, error } = await admin.createUser({
    email, password: providerPassword(password), email_confirm: true, app_metadata: { forge_operation: operation },
  });
  if (data.user && !error) return data.user.id;
  if (error?.status === 422 || error?.code === "email_exists") {
    const previous = await context.db.one<{ uid: string | null }>("SELECT forge.provisioned_auth_user($1,$2) AS uid", [email, operation]);
    if (previous?.uid) {
      const retried = await admin.updateUserById(previous.uid, { password: providerPassword(password) });
      if (!retried.error) return previous.uid;
    }
    if (error.code === "weak_password" || error.code === "validation_failed") invalid("Supabase rejected the email or password.");
    conflict("Email is already registered.", "duplicate-email");
  }
  throw new Problem(503, "auth-unavailable", "Supabase Auth is temporarily unavailable.");
}

export async function throttle(context: Context, key: string): Promise<void> {
  // CF-Connecting-IP is set by Cloudflare. Local development uses a shared bucket.
  const address = context.request.headers.get("cf-connecting-ip") ?? "local";
  const row = await context.db.one<{ attempts: number }>(`
    INSERT INTO forge.auth_throttles (bucket, minute, attempts)
    VALUES ($1, date_trunc('minute',now()), 1)
    ON CONFLICT (bucket, minute) DO UPDATE SET attempts=least(11,auth_throttles.attempts+1)
    RETURNING attempts
  `, [signature(`rate:${address}:${key}`)]);
  if (row && row.attempts > 10) {
    context.headers.set("Retry-After", "60");
    throw new Problem(429, "rate-limit-exceeded", "Maximum login attempts per minute exceeded. Try again shortly.");
  }
}

export function badLogin(): never { throw new Problem(401, "invalid-credentials", "Invalid email, password, or MFA code."); }
