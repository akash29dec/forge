import "server-only";
import { createHash, createHmac } from "node:crypto";

/**
 * Presigned Cloudflare R2 links (S3 Signature V4, query form).
 *
 * Files go straight between the browser and R2; the Worker only signs a short
 * lived link, so no file bytes pass through Workers CPU or the database.
 */
export interface MediaStore { accountId: string; bucket: string; accessKeyId: string; secretAccessKey: string }

export function mediaStore(): MediaStore | null {
  const accountId = process.env.FORGE_R2_ACCOUNT_ID?.trim() ?? "";
  const bucket = process.env.FORGE_MEDIA_BUCKET?.trim() ?? "";
  const accessKeyId = process.env.FORGE_R2_ACCESS_KEY_ID?.trim() ?? "";
  const secretAccessKey = process.env.FORGE_R2_SECRET_ACCESS_KEY?.trim() ?? "";
  if (!/^[a-f0-9]{32}$/i.test(accountId) || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) || !accessKeyId || !secretAccessKey) return null;
  return { accountId, bucket, accessKeyId, secretAccessKey };
}

const encode = (value: string) =>
  encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const hmac = (key: string | Buffer, value: string) => createHmac("sha256", key).update(value).digest();

export function presign(
  store: MediaStore,
  method: "GET" | "PUT" | "DELETE",
  /** Empty for requests about the whole bucket. */
  key: string,
  { expiresSeconds, headers = {}, query: extra = {}, now = new Date() }: { expiresSeconds: number; headers?: Record<string, string>; query?: Record<string, string>; now?: Date },
): string {
  const host = `${store.accountId}.r2.cloudflarestorage.com`;
  const path = `/${[store.bucket, ...(key ? key.split("/") : [])].map(encode).join("/")}`;
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const scope = `${stamp.slice(0, 8)}/auto/s3/aws4_request`;
  const signed = Object.entries({ ...headers, host })
    .map(([name, value]) => [name.toLowerCase(), value.trim()] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const signedHeaders = signed.map(([name]) => name).join(";");
  const query = ([
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${store.accessKeyId}/${scope}`],
    ["X-Amz-Date", stamp],
    ["X-Amz-Expires", String(expiresSeconds)],
    ["X-Amz-SignedHeaders", signedHeaders],
    ...Object.entries(extra),
  ] as const).map(([name, value]) => [encode(name), encode(value)] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, value]) => `${name}=${value}`).join("&");
  const canonical = [method, path, query, ...signed.map(([name, value]) => `${name}:${value}`), "", signedHeaders, "UNSIGNED-PAYLOAD"].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", stamp, scope, createHash("sha256").update(canonical).digest("hex")].join("\n");
  const signingKey = ["auto", "s3", "aws4_request"].reduce<Buffer>(
    (key_, part) => hmac(key_, part), hmac(`AWS4${store.secretAccessKey}`, stamp.slice(0, 8)));
  return `https://${host}${path}?${query}&X-Amz-Signature=${hmac(signingKey, toSign).toString("hex")}`;
}

export interface StoredObject { key: string; bytes: number; modified: number }

const unescapeXml = (text: string) => text.replace(/&(lt|gt|quot|apos|amp);/g, (_, name: string) => ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" })[name]!);

/** Every object under `prefix`, a thousand per request. */
export async function listObjects(store: MediaStore, prefix: string): Promise<StoredObject[]> {
  const found: StoredObject[] = [];
  let token: string | undefined;
  for (let page = 0; page < 10; page++) {
    const response = await fetch(presign(store, "GET", "", { expiresSeconds: 60, query: { "list-type": "2", prefix, ...(token ? { "continuation-token": token } : {}) } }));
    if (!response.ok) throw new Error(`Listing the bucket failed with ${response.status}.`);
    const xml = await response.text();
    for (const [, entry = ""] of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const field = (name: string) => unescapeXml(new RegExp(`<${name}>([^<]*)</${name}>`).exec(entry)?.[1] ?? "");
      found.push({ key: field("Key"), bytes: Number(field("Size")) || 0, modified: Date.parse(field("LastModified")) || Date.now() });
    }
    token = /<NextContinuationToken>([^<]*)</.exec(xml)?.[1];
    if (!token) return found;
    token = unescapeXml(token);
  }
  return found;
}

export async function deleteObject(store: MediaStore, key: string): Promise<boolean> {
  const response = await fetch(presign(store, "DELETE", key, { expiresSeconds: 60 }), { method: "DELETE" });
  await response.arrayBuffer();
  return response.ok;
}
