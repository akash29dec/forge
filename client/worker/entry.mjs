// Cloudflare Worker entry: the OpenNext app, group chat sockets and a Cron Trigger for Phase 1 access rules.
// The cron calls the app's own /api/v1/webhooks/access-scheduler route in-process (no network hop),
// authenticated with an HMAC of FORGE_APP_SECRET, so no extra secret has to be configured.
import app from "../.open-next/worker.js";
import { handleChatSocket, SOCKET_PATH } from "./chat-room.mjs";

export { ChatRoom } from "./chat-room.mjs";

export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "../.open-next/worker.js";

function base64urlToBytes(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

function bytesToBase64url(bytes) {
  let binary = "";
  for (const b of new Uint8Array(bytes)) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function schedulerToken(secret) {
  const key = await crypto.subtle.importKey("raw", base64urlToBytes(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("forge:access-scheduler:v1"));
  return bytesToBase64url(mac);
}

const worker = {
  // Chat sockets go straight to their group's Durable Object; everything else is the Next.js app.
  fetch: (request, env, ctx) => (new URL(request.url).pathname === SOCKET_PATH ? handleChatSocket(request, env) : app.fetch(request, env, ctx)),
  async scheduled(controller, env, ctx) {
    if (!env.FORGE_APP_SECRET) return;
    const token = await schedulerToken(env.FORGE_APP_SECRET);
    const request = new Request("https://forge-scheduler.internal/api/v1/webhooks/access-scheduler", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: "{}",
    });
    const response = await app.fetch(request, env, ctx);
    if (!response.ok) console.error("Access scheduler run failed", { status: response.status, cron: controller.cron });
    await response.body?.cancel();
  },
};

export default worker;
