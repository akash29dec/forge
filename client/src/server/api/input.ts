import type { Context } from "./context";
import { invalid, Problem } from "./problem";

export type Data = Record<string, unknown>;

export function object(value: unknown): Data {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Expected a JSON object.");
  return value as Data;
}

export async function json(context: Context): Promise<Data> {
  const lengthLimit = 1024 * 1024;
  if (Number(context.request.headers.get("content-length")) > lengthLimit) {
    throw new Problem(413, "payload-too-large", "Request exceeds 1 MiB.");
  }
  const reader = context.request.body?.getReader();
  if (!reader) invalid("A JSON body is required.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let payload = "";
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > lengthLimit) {
        await reader.cancel();
        throw new Problem(413, "payload-too-large", "Request exceeds 1 MiB.");
      }
      payload += decoder.decode(value, { stream: true });
    }
    return object(JSON.parse(payload + decoder.decode()));
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem(400, "validation-error", "Malformed JSON body.");
  } finally {
    reader.releaseLock();
  }
}

export function string(value: unknown, field: string, limit = 200): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > limit || value.includes("\0")) {
    invalid(`${field} is required and must be at most ${limit} characters.`);
  }
  return value.trim();
}

export function optional(value: unknown, field: string, limit = 200): string | null {
  return value == null || value === "" ? null : string(value, field, limit);
}

export function integer(value: unknown, field: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    invalid(`${field} must be a whole number between ${min} and ${max}.`);
  }
  return value;
}

export function choice<const T extends readonly string[]>(value: unknown, field: string, values: T): T[number] {
  if (typeof value !== "string" || !values.includes(value)) invalid(`Invalid ${field}.`);
  return value as T[number];
}

export function day(value: unknown, field: string): string {
  const date = string(value, field, 10);
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== date) {
    invalid(`Invalid ${field}. Use YYYY-MM-DD.`);
  }
  return date;
}

export function instant(value: unknown, field: string): string {
  const raw = string(value, field, 45);
  const date = new Date(raw);
  if (!/T.*(?:Z|[+-]\d\d:\d\d)$/i.test(raw) || !Number.isFinite(+date)) invalid(`Invalid ${field}.`);
  return date.toISOString();
}

export function queryKeys(context: Context, keys: string[]): void {
  for (const key of context.query.keys()) {
    if (!keys.includes(key)) throw new Problem(400, "validation-error", `Unknown query parameter: ${key}`);
  }
}

export function limit(context: Context, fallback = 25): number {
  const input = context.query.get("limit");
  if (input == null || !input.trim()) return fallback;
  if (!/^\d{1,3}$/.test(input) || +input < 1 || +input > 100) {
    throw new Problem(400, "validation-error", "limit must be between 1 and 100.");
  }
  return +input;
}

export function jsonObjectString(raw: unknown, field: string): string {
  if (typeof raw !== "string" || !raw || Buffer.byteLength(raw) > 32768) invalid(`${field} must be JSON under 32 KB.`);
  try {
    object(JSON.parse(raw, (key, value: unknown) => {
      if (["__proto__", "prototype", "constructor"].includes(key) || key.includes("\0")
        || (typeof value === "string" && value.includes("\0"))) throw new Error();
      return value;
    }));
  } catch { invalid(`${field} must be a valid JSON object.`); }
  return raw;
}
