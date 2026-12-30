// Live classes and meetings on Cloudflare: one Durable Object per meeting, next to group chat.
//
// The object knows who is in the room, who waits outside and what each person may do. Video and
// sound do not pass through it: they go to Cloudflare Realtime (the SFU), and this object makes
// every call to it, so nobody ever holds the account's secret or another person's track address.
//
// Plain ESM: it is bundled into the Worker by wrangler and run as it is by the tests.
import { readTicket } from "./chat-room.mjs";

export const MEETING_SOCKET_PATH = "/live-socket";
export const MEETING_PROTOCOL = "forge.live";
const TICKET_PURPOSE = "forge:meeting-ticket:v1.";

const MAX_PEOPLE = 150;
const MAX_CHAT = 300;
/** How long a person who lost the connection keeps their place. */
const GRACE_MS = 25_000;
/** Faster than any real connection watching a class, so a false report cannot use up the month. */
const MAX_BYTES_PER_SECOND = 2_500_000;
const REACTIONS = ["👏", "❤️", "🔥", "😂", "🎉", "👍"];
const RIGHTS = ["mic", "cam", "screen", "chat"];
const KINDS = ["mic", "cam", "screen", "sound"];
const STUN = [{ urls: ["stun:stun.cloudflare.com:3478"] }];
/** What students may do when a room opens. */
const START_RIGHTS = {
  meeting: { mic: true, cam: true, screen: true, chat: true },
  class: { mic: false, cam: true, screen: false, chat: true },
  broadcast: { mic: false, cam: false, screen: false, chat: true },
};

/** Close codes: 4000 over, 4001 ask for a new ticket, 4003 not allowed in, 4009 opened on another screen. */
export const CLOSED = { over: 4000, again: 4001, refused: 4003, elsewhere: 4009 };

export async function handleMeetingSocket(request, env) {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("Expected a WebSocket.", { status: 426 });
  const [protocol, ticket] = (request.headers.get("sec-websocket-protocol") ?? "").split(",").map((part) => part.trim());
  const claims = protocol === MEETING_PROTOCOL && env.FORGE_APP_SECRET && env.MEETINGS ? await readTicket(ticket, env.FORGE_APP_SECRET, Date.now(), TICKET_PURPOSE) : null;
  if (!claims) return new Response("Sign in again to join.", { status: 403 });
  const room = env.MEETINGS.get(env.MEETINGS.idFromName(`${claims.branch}:${claims.meeting}`));
  return room.fetch("https://live/connect", { headers: { upgrade: "websocket", "x-live-claims": encodeURIComponent(JSON.stringify(claims)) } });
}

class SfuError extends Error {}

export class MeetingRoom {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.create();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  create() {
    this.sql.exec("CREATE TABLE IF NOT EXISTS room (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS people (
      id TEXT PRIMARY KEY, login TEXT NOT NULL UNIQUE, device TEXT NOT NULL, user TEXT NOT NULL, member TEXT, name TEXT NOT NULL, full TEXT NOT NULL,
      host INTEGER NOT NULL, record INTEGER NOT NULL, state TEXT NOT NULL, hand INTEGER NOT NULL DEFAULT 0, mic INTEGER NOT NULL DEFAULT 0,
      tracks TEXT NOT NULL DEFAULT '{}', may TEXT NOT NULL DEFAULT '{}', up TEXT, down TEXT, joined INTEGER NOT NULL DEFAULT 0, gone INTEGER NOT NULL DEFAULT 0, counted INTEGER NOT NULL DEFAULT 0)`);
    this.sql.exec("CREATE TABLE IF NOT EXISTS log (user TEXT PRIMARY KEY, member TEXT, name TEXT NOT NULL, first INTEGER NOT NULL, last INTEGER NOT NULL, seconds INTEGER NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS chat (seq INTEGER PRIMARY KEY AUTOINCREMENT, sender TEXT NOT NULL, name TEXT NOT NULL, full TEXT NOT NULL, host INTEGER NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL)");
    // People a host turned away or took out. They have to be let in again.
    this.sql.exec("CREATE TABLE IF NOT EXISTS barred (user TEXT PRIMARY KEY)");
  }

  rows(query, ...values) { return this.sql.exec(query, ...values).toArray(); }
  get(key, fallback = null) {
    const row = this.rows("SELECT v FROM room WHERE k=?", key)[0];
    return row ? JSON.parse(row.v) : fallback;
  }
  put(key, value) { this.sql.exec("INSERT INTO room (k,v) VALUES (?,?) ON CONFLICT (k) DO UPDATE SET v=excluded.v", key, JSON.stringify(value)); }
  person(id) { return this.rows("SELECT * FROM people WHERE id=?", String(id))[0] ?? null; }
  everyone(state = "in") { return this.rows("SELECT * FROM people WHERE state=? ORDER BY joined,id", state); }

  // ---------- The API's side ----------

  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/connect") return this.connect(request);
    // Only the API reaches these: the Worker forwards nothing but /connect from outside.
    const body = await request.json();
    if (pathname === "/internal/status") return Response.json({ people: this.everyone().length, hosts: this.everyone().filter((row) => row.host).length, waiting: this.everyone("lobby").length, bytes: this.get("bytes", 0) });
    if (pathname === "/internal/admit") return Response.json(this.admitMembers(body.members));
    if (pathname === "/internal/end") return Response.json(this.end(String(body.reason ?? "The host ended the class.")));
    if (pathname === "/internal/forget") {
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
      this.create();
      return Response.json({ ok: true });
    }
    return new Response("Not found.", { status: 404 });
  }

  /** Sends everyone home and returns who was there. The API deletes the room once that is saved. */
  end(reason) {
    this.put("over", reason);
    for (const row of this.rows("SELECT * FROM people")) this.remove(row, CLOSED.over, reason, false);
    return {
      bytes: this.get("bytes", 0),
      people: this.rows("SELECT * FROM log ORDER BY first").map(({ user, member, name, first, last, seconds }) => ({ user, member, name, first, last, seconds })),
    };
  }

  // ---------- Coming in ----------

  connect(request) {
    const claims = JSON.parse(decodeURIComponent(request.headers.get("x-live-claims")));
    const over = this.get("over");
    if (over) return refuse(CLOSED.over, over);
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ claims });
    return new Response(null, { status: 101, webSocket: client, headers: { "sec-websocket-protocol": MEETING_PROTOCOL } });
  }

  async hello(socket, claims, message) {
    const over = this.get("over");
    if (over) return close(socket, CLOSED.over, over);
    const device = String(message.device ?? "").slice(0, 64);
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(device)) return;
    const now = Date.now();
    // A student is in the room once; staff may join from the laptop and a phone.
    const login = claims.host ? `${claims.user}:${device}` : claims.user;
    const before = this.rows("SELECT * FROM people WHERE login=?", login)[0];
    if (!before && this.rows("SELECT count(*) AS n FROM people")[0].n >= MAX_PEOPLE) return close(socket, CLOSED.refused, "This class is full.");
    if (!claims.host && before?.state !== "in" && this.get("locked", false)) return close(socket, CLOSED.refused, "The host has locked this class.");

    // The newest ticket carries what staff last saved about the meeting.
    if (claims.issuedAt >= this.get("ticketAt", 0)) {
      this.put("ticketAt", claims.issuedAt);
      const changed = this.get("format") !== claims.format;
      for (const key of ["title", "format", "quality", "budget"]) this.put(key, claims[key]);
      if (changed) this.put("may", START_RIGHTS[claims.format]);
    }

    for (const other of this.ctx.getWebSockets()) {
      if (other !== socket && before && other.deserializeAttachment()?.id === before.id) {
        other.serializeAttachment({});
        close(other, CLOSED.elsewhere, "You joined from another screen.");
      }
    }
    const barred = this.rows("SELECT 1 FROM barred WHERE user=?", claims.user).length > 0;
    const same = before?.device === device && message.resume === true;
    let id = before?.id;
    if (before) {
      // A dropped connection keeps its video sessions; a new page starts new ones.
      this.sql.exec("UPDATE people SET device=?,name=?,full=?,record=?,gone=0 WHERE id=?", device, claims.name, claims.full, claims.record ? 1 : 0, id);
      if (!same) this.sql.exec("UPDATE people SET tracks='{}',up=NULL,down=NULL,mic=0,hand=0 WHERE id=?", id);
    } else {
      id = crypto.randomUUID().slice(0, 8);
      this.sql.exec("INSERT INTO people (id,login,device,user,member,name,full,host,record,state,counted) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        id, login, device, claims.user, claims.member ?? null, claims.name, claims.full, claims.host ? 1 : 0, claims.record ? 1 : 0, "new", now);
    }
    socket.serializeAttachment({ claims: { until: claims.until }, id });

    if (before?.state === "in") {
      if (!same) this.tell(this.person(id), id);
      return this.welcome(socket, id, true);
    }
    if (claims.host) {
      if (!this.get("startedAt")) this.put("startedAt", now);
      await this.enter(id, socket);
      // Those who came early and were expected.
      for (const early of this.everyone("early")) await this.enter(early.id);
      return;
    }
    if (!claims.direct || barred) return this.wait(id, "lobby");
    return this.get("startedAt") ? this.enter(id, socket) : this.wait(id, "early");
  }

  wait(id, state) {
    this.sql.exec("UPDATE people SET state=? WHERE id=?", state, id);
    this.send(id, { type: "wait", why: state === "early" ? "host" : "admit", title: this.get("title") });
    if (state === "lobby") this.tell(this.person(id));
  }

  async enter(id, socket = this.socketOf(id)) {
    const now = Date.now();
    this.sql.exec("UPDATE people SET state='in',joined=?,counted=? WHERE id=?", now, now, id);
    const row = this.person(id);
    this.sql.exec("INSERT INTO log (user,member,name,first,last,seconds) VALUES (?,?,?,?,?,0) ON CONFLICT (user) DO UPDATE SET last=excluded.last", row.user, row.member, row.full, now, now);
    this.tell(row, id);
    if (socket) await this.welcome(socket, id, false);
  }

  async welcome(socket, id, resumed) {
    const ice = await this.iceServers();
    const me = this.person(id);
    if (!me) return;
    const seen = me.host ? this.rows("SELECT * FROM people WHERE state IN ('in','lobby') ORDER BY joined,id") : this.everyone();
    reply(socket, {
      type: "welcome", you: id, resumed: resumed && Boolean(me.up || me.down), room: this.info(), ice, now: Date.now(),
      people: seen.map((row) => view(row, me.host)),
      chat: this.rows("SELECT * FROM chat ORDER BY seq").map((row) => line(row, me.host)),
    });
  }

  admitMembers(members) {
    const list = Array.isArray(members) ? members : [];
    let admitted = 0;
    for (const row of this.everyone("lobby")) {
      if (!row.member || !list.includes(row.member)) continue;
      this.sql.exec("DELETE FROM barred WHERE user=?", row.user);
      void this.admit(row);
      admitted += 1;
    }
    return { admitted };
  }

  admit(row) {
    this.sql.exec("DELETE FROM barred WHERE user=?", row.user);
    return this.enter(row.id);
  }

  // ---------- Leaving ----------

  remove(row, code, reason, announce = true) {
    if (row.state === "in") this.clockOut(row);
    this.sql.exec("DELETE FROM people WHERE id=?", row.id);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket.deserializeAttachment()?.id !== row.id) continue;
      socket.serializeAttachment({});
      close(socket, code, reason);
    }
    if (!announce) return;
    let changed = false;
    if (this.get("spotlight") === row.id) { this.put("spotlight", null); changed = true; }
    if (this.get("recording")?.id === row.id) { this.put("recording", null); changed = true; }
    this.broadcast(() => ({ type: "left", id: row.id }), row.state === "in" ? undefined : (viewer) => viewer.host);
    if (changed) this.tellRoom();
  }

  clockOut(row, at = row.gone || Date.now()) {
    this.sql.exec("UPDATE log SET last=max(last,?),seconds=seconds+? WHERE user=?", at, Math.max(0, Math.round((at - row.joined) / 1000)), row.user);
  }

  async webSocketClose(socket) {
    const { id } = socket.deserializeAttachment() ?? {};
    close(socket, 1000, "Closed.");
    if (!id || !this.person(id)) return;
    this.sql.exec("UPDATE people SET gone=? WHERE id=?", Date.now(), id);
    if (!await this.ctx.storage.getAlarm()) await this.ctx.storage.setAlarm(Date.now() + GRACE_MS);
  }

  async webSocketError(socket) { await this.webSocketClose(socket); }

  /** Takes out those who did not come back. */
  async alarm() {
    const now = Date.now();
    for (const row of this.rows("SELECT * FROM people WHERE gone>0 AND gone<=?", now - GRACE_MS + 500)) this.remove(row, 1000, "Gone.");
    const next = this.rows("SELECT min(gone) AS at FROM people WHERE gone>0")[0].at;
    if (next) await this.ctx.storage.setAlarm(Math.max(now + 1000, next + GRACE_MS));
  }

  // ---------- Messages ----------

  async webSocketMessage(socket, raw) {
    const held = socket.deserializeAttachment();
    if (!held?.claims || held.claims.until <= Date.now()) return close(socket, CLOSED.again, "Ask for a new ticket.");
    let message;
    try {
      if (typeof raw !== "string" || raw.length > 1_000_000) return;
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (message?.type === "hello") return held.id ? undefined : this.hello(socket, held.claims, message);
    const me = held.id ? this.person(held.id) : null;
    if (!me) return;
    if (message.type === "leave") return this.remove(me, 1000, "Left.");
    if (me.state !== "in") return;
    switch (message.type) {
      case "rtc": return this.rtc(socket, me, message);
      case "mic": return this.change(me, { mic: message.on === true && this.allowed(me, "mic") ? 1 : 0 });
      case "hand": return this.change(me, { hand: message.up === true ? me.hand || Date.now() : 0 });
      case "react": if (REACTIONS.includes(message.emoji)) this.broadcast(() => ({ type: "react", id: me.id, emoji: message.emoji })); return;
      case "chat": return this.say(socket, me, message);
      case "bytes": return this.count(me, Number(message.n));
      case "host": if (me.host) return this.command(me, message);
    }
  }

  say(socket, me, message) {
    const text = typeof message.text === "string" ? message.text.trim().slice(0, 1000) : "";
    if (!text) return;
    if (!this.allowed(me, "chat")) return reply(socket, { type: "problem", message: "The host has switched chat off." });
    if (this.rows("SELECT count(*) AS n FROM chat WHERE sender=? AND at>?", me.id, Date.now() - 30_000)[0].n >= 15) return reply(socket, { type: "problem", message: "You're sending very fast. Wait a moment." });
    const row = this.rows("INSERT INTO chat (sender,name,full,host,body,at) VALUES (?,?,?,?,?,?) RETURNING *", me.id, me.name, me.full, me.host, text, Date.now())[0];
    this.sql.exec("DELETE FROM chat WHERE seq<=?", row.seq - MAX_CHAT);
    this.broadcast((viewer) => ({ type: "chat", line: line(row, viewer.host) }));
  }

  /** Adds up what each app says it received, to keep the month inside the free allowance. */
  count(me, reported) {
    if (!Number.isFinite(reported) || reported <= 0) return;
    const now = Date.now();
    const bytes = Math.round(Math.min(reported, ((now - me.counted) / 1000 + 5) * MAX_BYTES_PER_SECOND));
    this.sql.exec("UPDATE people SET counted=? WHERE id=?", now, me.id);
    const total = this.get("bytes", 0) + bytes;
    this.put("bytes", total);
    const budget = this.get("budget");
    if (typeof budget === "number" && total > budget) {
      const reason = "This month's free streaming allowance is used up.";
      for (const row of this.rows("SELECT * FROM people")) this.remove(row, CLOSED.refused, reason, false);
    }
  }

  command(me, message) {
    const target = message.id ? this.person(message.id) : null;
    const student = target && !target.host ? target : null;
    switch (message.do) {
      case "admit":
        if (target?.state === "lobby") return this.admit(target);
        if (message.id === "all") return Promise.all(this.everyone("lobby").map((row) => this.admit(row)));
        return;
      case "deny":
      case "remove":
        if (!student) return;
        this.sql.exec("INSERT OR IGNORE INTO barred (user) VALUES (?)", student.user);
        return this.remove(student, CLOSED.refused, message.do === "deny" ? "The host did not let you in." : "The host removed you from this class.");
      case "mute":
        for (const row of message.id === "all" ? this.everyone().filter((r) => !r.host) : target ? [target] : []) {
          if (!row.mic) continue;
          this.change(row, { mic: 0 });
          this.send(row.id, { type: "stop", kinds: ["mic"], by: me.full });
        }
        return;
      case "lower":
        for (const row of message.id === "all" ? this.everyone() : target ? [target] : []) if (row.hand) this.change(row, { hand: 0 });
        return;
      case "allow":
        // For one student, or for everyone who has no rule of their own.
        if (!RIGHTS.includes(message.right)) return;
        if (student) {
          this.change(student, { may: JSON.stringify({ ...JSON.parse(student.may), [message.right]: message.on === true }), ...(message.on === true && message.right === "mic" ? { hand: 0 } : {}) });
          return this.enforce(this.person(student.id));
        }
        if (message.id) return;
        this.put("may", { ...this.get("may"), [message.right]: message.on === true });
        for (const row of this.everyone()) {
          const may = JSON.parse(row.may);
          if (message.right in may) { delete may[message.right]; this.change(row, { may: JSON.stringify(may) }); }
        }
        this.tellRoom();
        for (const row of this.everyone()) this.enforce(row);
        return;
      case "spotlight":
        this.put("spotlight", target?.state === "in" ? target.id : null);
        return this.tellRoom();
      case "lock":
        this.put("locked", message.on === true);
        return this.tellRoom();
      case "record": {
        const now = this.get("recording");
        if (message.on === true ? !me.record || (now && now.id !== me.id) : now?.id !== me.id) return;
        this.put("recording", message.on === true ? { id: me.id, name: me.full } : null);
        return this.tellRoom();
      }
    }
  }

  /** Stops what a student is no longer allowed to send. */
  enforce(row) {
    const kinds = Object.keys(JSON.parse(row.tracks)).filter((kind) => !this.allowed(row, kind === "sound" ? "screen" : kind));
    if (!kinds.length) return;
    const tracks = JSON.parse(row.tracks);
    for (const kind of kinds) delete tracks[kind];
    this.change(row, { tracks: JSON.stringify(tracks), ...(kinds.includes("mic") ? { mic: 0 } : {}) });
    this.send(row.id, { type: "stop", kinds, by: "" });
  }

  allowed(row, right) {
    return Boolean(row.host || (JSON.parse(row.may)[right] ?? this.get("may")?.[right]));
  }

  // ---------- Video and sound ----------

  /** One request from an app's connection to Cloudflare Realtime. Every answer carries the request's number. */
  async rtc(socket, me, message) {
    try {
      reply(socket, { type: "rtc", n: message.n, ...await this.sfuCall(me, message) });
    } catch (error) {
      if (!(error instanceof SfuError)) console.error("Live class request failed", { op: message.op, message: error instanceof Error ? error.message : "unknown" });
      reply(socket, { type: "rtc", n: message.n, error: error instanceof SfuError ? error.message : "The video server did not answer." });
    }
  }

  async sfuCall(me, message) {
    const sdp = typeof message.sdp === "string" ? message.sdp : "";
    switch (message.op) {
      case "publish": {
        const wanted = (Array.isArray(message.tracks) ? message.tracks : []).filter((t) => KINDS.includes(t?.kind)).slice(0, 4);
        if (!wanted.length || wanted.some((t) => !this.allowed(me, t.kind === "sound" ? "screen" : t.kind))) throw new SfuError("The host has not allowed this.");
        const session = await this.session(me.id, "up");
        const made = wanted.map((t) => ({ kind: t.kind, mid: String(t.mid), v: crypto.randomUUID().slice(0, 8), layers: (Array.isArray(t.layers) ? t.layers : []).filter((l) => /^[a-c]$/.test(l)) }));
        const answer = await this.sfu(`sessions/${session}/tracks/new`, "POST", {
          sessionDescription: { type: "offer", sdp },
          tracks: made.map((t) => ({ location: "local", mid: t.mid, trackName: `${t.kind}-${t.v}` })),
        });
        const failed = answer.tracks?.find((t) => t.errorCode);
        if (failed) throw new SfuError(failed.errorDescription ?? "The video server refused the camera.");
        // Kept back until the app says that data flows, so nobody asks for it too early.
        const row = this.person(me.id);
        if (!row) throw new SfuError("Join again.");
        const tracks = { ...JSON.parse(row.tracks), ...Object.fromEntries(made.map(({ kind, ...t }) => [kind, { ...t, wait: true }])) };
        this.sql.exec("UPDATE people SET tracks=? WHERE id=?", JSON.stringify(tracks), me.id);
        return { sdp: answer.sessionDescription?.sdp };
      }
      case "live": {
        const tracks = JSON.parse(me.tracks);
        for (const kind of message.kinds ?? []) if (tracks[kind]) delete tracks[kind].wait;
        this.change(me, { tracks: JSON.stringify(tracks) });
        return { ok: true };
      }
      case "unpublish": {
        const tracks = JSON.parse(me.tracks);
        for (const kind of message.kinds ?? []) delete tracks[kind];
        this.change(me, { tracks: JSON.stringify(tracks), ...((message.kinds ?? []).includes("mic") ? { mic: 0 } : {}) });
        return this.closeTracks(me.up, message.mids, sdp);
      }
      case "pull": {
        const room = this.info();
        const found = [];
        for (const wanted of (Array.isArray(message.tracks) ? message.tracks : []).slice(0, 48)) {
          const other = this.person(wanted?.id);
          const track = other?.state === "in" && other.up ? JSON.parse(other.tracks)[wanted.kind] : null;
          if (track && !track.wait && track.v === wanted.v && mayWatch(room, me, other, wanted.kind)) found.push({ wanted, other, track });
        }
        if (!found.length) return { tracks: [] };
        const session = await this.session(me.id, "down");
        const answer = await this.sfu(`sessions/${session}/tracks/new`, "POST", {
          tracks: found.map(({ wanted, other, track }) => ({
            location: "remote", sessionId: other.up, trackName: `${wanted.kind}-${track.v}`,
            ...(track.layers.length > 1 ? { simulcast: { preferredRid: track.layers.includes(wanted.rid) ? wanted.rid : track.layers[0], priorityOrdering: "asciibetical", ridNotAvailable: "asciibetical" } } : {}),
          })),
        });
        return {
          sdp: answer.requiresImmediateRenegotiation ? answer.sessionDescription?.sdp : null,
          tracks: found.map(({ wanted, other, track }) => {
            const got = answer.tracks?.find((t) => t.sessionId === other.up && t.trackName === `${wanted.kind}-${track.v}`);
            return { id: wanted.id, kind: wanted.kind, v: track.v, mid: got?.errorCode ? null : got?.mid ?? null };
          }),
        };
      }
      case "answer":
        if (!me.down) throw new SfuError("Join again.");
        await this.sfu(`sessions/${me.down}/renegotiate`, "PUT", { sessionDescription: { type: "answer", sdp } });
        return { ok: true };
      case "drop": return this.closeTracks(me.down, message.mids, sdp);
      case "layer":
        if (me.down) {
          await this.sfu(`sessions/${me.down}/tracks/update`, "PUT", {
            tracks: (Array.isArray(message.tracks) ? message.tracks : []).filter((t) => /^[a-c]$/.test(t?.rid)).slice(0, 48)
              .map((t) => ({ mid: String(t.mid), simulcast: { preferredRid: t.rid, priorityOrdering: "asciibetical", ridNotAvailable: "asciibetical" } })),
          });
        }
        return { ok: true };
      case "reset":
        // The app starts one of its two connections again.
        if (message.side === "down") this.sql.exec("UPDATE people SET down=NULL WHERE id=?", me.id);
        else this.change(me, { up: null, tracks: "{}" });
        return { ok: true };
      default: throw new SfuError("Unknown request.");
    }
  }

  async closeTracks(session, mids, sdp) {
    if (!session || !Array.isArray(mids) || !mids.length) return { sdp: null };
    const answer = await this.sfu(`sessions/${session}/tracks/close`, "PUT", {
      tracks: mids.slice(0, 64).map((mid) => ({ mid: String(mid) })), sessionDescription: { type: "offer", sdp }, force: false,
    });
    return { sdp: answer.sessionDescription?.sdp ?? null };
  }

  async session(id, side) {
    const held = this.person(id)?.[side];
    if (held) return held;
    const { sessionId } = await this.sfu("sessions/new", "POST");
    if (!sessionId || !this.person(id)) throw new SfuError("Join again.");
    this.sql.exec(`UPDATE people SET ${side === "up" ? "up" : "down"}=? WHERE id=?`, sessionId, id);
    return sessionId;
  }

  get base() { return this.env.FORGE_REALTIME_URL || "https://rtc.live.cloudflare.com/v1"; }

  async sfu(path, method, body) {
    const { FORGE_REALTIME_APP_ID: app, FORGE_REALTIME_APP_SECRET: secret } = this.env;
    if (!app || !secret) throw new SfuError("Live video is not set up yet.");
    const response = await fetch(`${this.base}/apps/${app}/${path}`, {
      method, headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(12_000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.errorCode) {
      console.error("Realtime refused a request", { path: path.replace(/sessions\/[^/]+/, "sessions/*"), status: response.status, code: data.errorCode ?? null, detail: data.errorDescription ?? null });
      throw new SfuError(response.status === 401 || response.status === 403 ? "The live video keys are wrong." : "The video server refused the request.");
    }
    return data;
  }

  /** Where the app finds Cloudflare. With a TURN key it also gets through strict office and hostel networks. */
  async iceServers() {
    const { FORGE_TURN_KEY_ID: key, FORGE_TURN_KEY_SECRET: secret } = this.env;
    if (!key || !secret) return STUN;
    const held = this.get("ice");
    if (held && held.until > Date.now()) return held.servers;
    try {
      const response = await fetch(`${this.base}/turn/keys/${key}/credentials/generate-ice-servers`, {
        method: "POST", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body: JSON.stringify({ ttl: 43_200 }), signal: AbortSignal.timeout(5_000),
      });
      const { iceServers } = await response.json();
      // Browsers refuse port 53 and would wait for it.
      const servers = [iceServers].flat().map((s) => ({ ...s, urls: [s.urls].flat().filter((url) => !/:53(\?|$)/.test(url)) }));
      if (!response.ok || !servers.length) throw new Error(`answered ${response.status}`);
      this.put("ice", { until: Date.now() + 3 * 3_600_000, servers });
      return servers;
    } catch (error) {
      console.error("TURN is not available", { message: error instanceof Error ? error.message : "unknown" });
      return STUN;
    }
  }

  // ---------- Telling people ----------

  info() {
    return {
      title: this.get("title", ""), format: this.get("format", "meeting"), quality: this.get("quality", "standard"), may: this.get("may", START_RIGHTS.meeting),
      locked: this.get("locked", false), spotlight: this.get("spotlight"), recording: this.get("recording")?.name ?? null, startedAt: this.get("startedAt") ?? 0,
    };
  }

  /** Saves some columns of one person and tells the room. Column names come from this file only. */
  change(row, values) {
    const names = Object.keys(values);
    this.sql.exec(`UPDATE people SET ${names.map((name) => `${name}=?`).join(",")} WHERE id=?`, ...Object.values(values), row.id);
    const next = this.person(row.id);
    if (next) this.tell(next);
  }

  tell(row, except = null) {
    this.broadcast((viewer) => ({ type: "person", person: view(row, viewer.host) }), (viewer) => viewer.id !== except && (row.state === "in" || viewer.host));
  }
  tellRoom() {
    const room = this.info();
    this.broadcast(() => ({ type: "room", room }));
  }

  /** `make` runs once for hosts and once for students, who see short names. */
  broadcast(make, filter = () => true) {
    const people = new Map(this.everyone().map((row) => [row.id, row]));
    const made = {};
    for (const socket of this.ctx.getWebSockets()) {
      const viewer = people.get(socket.deserializeAttachment()?.id);
      if (!viewer || !filter(viewer)) continue;
      const key = viewer.host ? "host" : "student";
      made[key] ??= JSON.stringify(make(viewer));
      transmit(socket, made[key]);
    }
  }
  socketOf(id) { return this.ctx.getWebSockets().find((socket) => socket.deserializeAttachment()?.id === id) ?? null; }
  send(id, value) {
    const socket = this.socketOf(id);
    if (socket) reply(socket, value);
  }
}

/** The same rule as in client/src/lib/meetings/types.ts. */
function mayWatch(room, viewer, person, kind) {
  return Boolean(viewer.host || person.host || room.spotlight === person.id || kind !== "cam" || room.format === "meeting");
}

function view(row, full) {
  const tracks = JSON.parse(row.tracks);
  return {
    id: row.id, name: full ? row.full : row.name, host: Boolean(row.host), waiting: row.state !== "in", hand: row.hand, mic: Boolean(row.mic), may: JSON.parse(row.may),
    tracks: Object.fromEntries(Object.entries(tracks).filter(([, track]) => !track.wait).map(([kind, { v, layers }]) => [kind, { v, layers }])),
  };
}
const line = (row, full) => ({ seq: row.seq, from: row.sender, name: full ? row.full : row.name, host: Boolean(row.host), text: row.body, at: row.at });

function refuse(code, reason) {
  const [client, server] = Object.values(new WebSocketPair());
  server.accept();
  server.close(code, reason);
  return new Response(null, { status: 101, webSocket: client, headers: { "sec-websocket-protocol": MEETING_PROTOCOL } });
}
const reply = (socket, value) => transmit(socket, JSON.stringify(value));
function transmit(socket, text) {
  try {
    socket.send(text);
  } catch {
    // The other end has gone; it comes back with "hello".
  }
}
function close(socket, code, reason) {
  try {
    socket.close(code, reason);
  } catch {
    // Already closed.
  }
}
