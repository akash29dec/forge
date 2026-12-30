import { mayUse, mayWatch, type Kind, type MeetingTicket, type Person, type Right, type RoomInfo, type RoomMessage } from "./types";
import { bestLayer, cameraLayers, screenLayers, tuneOpus } from "./quality";

/**
 * One person's side of a live class, for the staff portal and the student app alike.
 *
 * A WebSocket to the room (worker/meeting-room.mjs) says who is there and what they may do.
 * Two WebRTC connections to Cloudflare carry the media: `up` sends this person's camera,
 * microphone and screen, `down` receives the others. Both are kept in step with what is
 * wanted by `syncUp` and `syncDown`, so a lost connection is repaired by running them again.
 */
export type MeetingStatus = "ready" | "connecting" | "waiting" | "in" | "reconnecting" | "closed";
export interface MeetingState {
  status: MeetingStatus;
  /** Why someone waits: the host has not come yet, or has to let them in. */
  wait: "host" | "admit" | null;
  /** Why it ended or could not open. */
  reason: string | null;
  /** 4000 over, 4003 refused, 4009 opened elsewhere; 0 when the person left. */
  code: number;
  ticket: MeetingTicket | null;
  you: string;
  room: RoomInfo | null;
  people: Person[];
  chat: RoomMessage[];
  mic: boolean;
  /** This device's own picture and shared screen. */
  cam: MediaStreamTrack | null;
  screen: MediaStreamTrack | null;
  /** What arrives from the others, by `mediaKey`. */
  media: ReadonlyMap<string, MediaStreamTrack>;
  /** Who is talking, loudest first. */
  speaking: string[];
  notice: { text: string; at: number } | null;
}
export type HostCommand =
  | { do: "admit" | "deny" | "remove" | "mute" | "lower"; id: string }
  | { do: "allow"; right: Right; on: boolean; id?: string }
  | { do: "spotlight"; id: string | null }
  | { do: "lock" | "record"; on: boolean };

export interface MeetingOptions {
  ticket: () => Promise<MeetingTicket>;
  /** Such as `wss://academy.example/live-socket`. */
  url: string;
  onChange: (state: MeetingState) => void;
  onReaction?: (id: string, emoji: string) => void;
}
export const mediaKey = (id: string, kind: Kind) => `${id}/${kind}`;
export const meetingSocketUrl = (origin: string) => `${origin.replace(/^http/, "ws")}/live-socket`;

interface Welcome { you: string; resumed: boolean; room: RoomInfo; ice: RTCIceServer[]; people: Person[]; chat: RoomMessage[] }
type Incoming =
  | ({ type: "welcome" } & Welcome)
  | { type: "wait"; why: "host" | "admit" }
  | { type: "person"; person: Person }
  | { type: "left"; id: string }
  | { type: "room"; room: RoomInfo }
  | { type: "chat"; line: RoomMessage }
  | { type: "react"; id: string; emoji: string }
  | { type: "stop"; kinds: Kind[]; by: string }
  | { type: "problem"; message: string }
  | { type: "rtc"; n: number; error?: string; [key: string]: unknown };
type SideName = "up" | "down";

const PING_MS = 25_000;
const BYTES_MS = 120_000;
const RPC_MS = 20_000;
/** Sound is small, but nobody can follow more voices than this. */
const MAX_VOICES = 50;
const PULL_AT_ONCE = 24;
/** A video that scrolls away for a moment is kept. */
const LINGER_MS = 3_000;
const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

function deviceProblem(error: unknown, what: string): string {
  const name = (error as { name?: string } | null)?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return `Allow the ${what} for this page in your browser or phone settings, then try again.`;
  if (name === "NotFoundError" || name === "OverconstrainedError") return `No ${what} was found on this device.`;
  if (name === "NotReadableError" || name === "AbortError") return `Another app is using the ${what}. Close it and try again.`;
  return `The ${what} could not be started.`;
}

export function createMeeting(options: MeetingOptions) {
  let state: MeetingState = {
    status: "ready", wait: null, reason: null, code: 0, ticket: null, you: "", room: null, people: [], chat: [],
    mic: false, cam: null, screen: null, media: new Map(), speaking: [], notice: null,
  };
  const set = (patch: Partial<MeetingState>) => { state = { ...state, ...patch }; options.onChange(state); };
  const notify = (text: string) => set({ notice: { text, at: Date.now() } });

  // ---------- The room's socket ----------

  const device = crypto.randomUUID();
  let socket: WebSocket | null = null;
  let ice: RTCIceServer[] = [];
  let attempt = 0;
  let joinedOnce = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let ping: ReturnType<typeof setInterval> | undefined;
  const timers: ReturnType<typeof setInterval>[] = [];
  let calls = 0;
  const waiting = new Map<number, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }>();

  const send = (value: object) => { if (socket?.readyState === 1) socket.send(JSON.stringify(value)); };
  function rpc<T>(op: string, body: object = {}): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (socket?.readyState !== 1) { reject(new Error("Not connected.")); return; }
      const n = ++calls;
      const timer = setTimeout(() => { waiting.delete(n); reject(new Error("The room did not answer.")); }, RPC_MS);
      waiting.set(n, {
        resolve: (value) => { clearTimeout(timer); resolve(value as T); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      send({ type: "rtc", n, op, ...body });
    });
  }

  async function connect() {
    clearTimeout(retry);
    if (state.status === "closed") return;
    let ticket: MeetingTicket;
    try {
      ticket = await options.ticket();
    } catch (error) {
      const problem = error as { status?: number; message?: string };
      // Ended, not found, not open yet or not set up: trying again will not help.
      if (problem.status && problem.status < 500 && problem.status !== 429 && problem.status !== 408) finish(problem.status === 409 ? 4000 : 4003, problem.message ?? "This class can't be opened.");
      else later();
      return;
    }
    if ((state.status as MeetingStatus) === "closed") return;
    set({ ticket });
    const next = new WebSocket(options.url, ["forge.live", ticket.ticket]);
    socket = next;
    next.onopen = () => {
      send({ type: "hello", device, resume: joinedOnce });
      ping = setInterval(() => { if (next.readyState === 1) next.send("ping"); }, PING_MS);
    };
    next.onmessage = (event) => { if (event.data !== "pong") receive(JSON.parse(String(event.data)) as Incoming); };
    next.onclose = (event) => {
      clearInterval(ping);
      if (socket !== next) return;
      socket = null;
      for (const call of waiting.values()) call.reject(new Error("The connection was lost."));
      waiting.clear();
      if (event.code === 4000 || event.code === 4003 || event.code === 4009) finish(event.code, event.reason);
      else if (event.code === 4001) void connect();
      else later();
    };
  }
  function later() {
    if (state.status === "closed") return;
    set({ status: joinedOnce ? "reconnecting" : "connecting" });
    clearTimeout(retry);
    retry = setTimeout(() => void connect(), Math.min(10_000, 500 * 2 ** attempt++));
  }

  function receive(message: Incoming) {
    switch (message.type) {
      case "rtc": {
        const call = waiting.get(message.n);
        waiting.delete(message.n);
        if (message.error) call?.reject(new Error(message.error));
        else call?.resolve(message);
        return;
      }
      case "welcome": return welcome(message);
      case "wait": attempt = 0; return set({ status: "waiting", wait: message.why });
      case "person": {
        const before = state.people.find((p) => p.id === message.person.id);
        const people = before ? state.people.map((p) => (p.id === message.person.id ? message.person : p)) : [...state.people, message.person];
        const was = state.room && mayUse(state.room, before ?? message.person, "mic");
        set({ people });
        if (message.person.id === state.you && state.room && before && !was && mayUse(state.room, message.person, "mic")) notify("The host lets you speak. You can switch your microphone on.");
        return sync();
      }
      case "left": set({ people: state.people.filter((p) => p.id !== message.id) }); return sync();
      case "room": {
        const me = self();
        const was = me && state.room && mayUse(state.room, me, "mic");
        set({ room: message.room });
        if (me && was === false && mayUse(message.room, me, "mic")) notify("Microphones are allowed now.");
        return sync();
      }
      case "chat": return set({ chat: [...state.chat, message.line].slice(-300) });
      case "react": return options.onReaction?.(message.id, message.emoji);
      case "problem": return notify(message.message);
      case "stop":
        if (message.by) {
          mute();
          return notify(`${message.by} muted you.`);
        }
        if (message.kinds.includes("mic")) mute();
        if (message.kinds.includes("cam")) stopCam();
        if (message.kinds.includes("screen")) stopScreen();
        notify("The host has switched this off for students.");
        return sync();
    }
  }

  function welcome({ you, resumed, room, ice: servers, people, chat }: Welcome) {
    attempt = 0;
    joinedOnce = true;
    ice = servers;
    if (!resumed) { drop("up", false); drop("down", false); }
    set({ status: "in", wait: null, you, room, people, chat });
    send({ type: "mic", on: state.mic });
    if (!timers.length) {
      timers.push(setInterval(() => void reportBytes(), BYTES_MS), setInterval(listen, 300));
    }
    fitCamera();
    sync();
  }

  function finish(code: number, reason: string | null) {
    if (state.status === "closed") return;
    clearTimeout(retry);
    clearInterval(ping);
    timers.splice(0).forEach(clearInterval);
    const held = socket;
    socket = null;
    held?.close(1000);
    drop("up", false);
    drop("down", false);
    mic?.stop();
    mic = null;
    state.cam?.stop();
    stopScreen();
    set({ status: "closed", code, reason, mic: false, cam: null, people: [], speaking: [] });
  }
  const self = () => state.people.find((p) => p.id === state.you) ?? null;
  const may = (right: Right) => { const me = self(); return Boolean(me && state.room && mayUse(state.room, me, right)); };
  const isHost = () => state.ticket?.host ?? false;

  // ---------- Both connections ----------

  const pcs: Record<SideName, RTCPeerConnection | null> = { up: null, down: null };
  const queues: Record<SideName, Promise<void>> = { up: Promise.resolve(), down: Promise.resolve() };
  const again: Record<SideName, boolean> = { up: false, down: false };
  const failures: Record<SideName, number> = { up: 0, down: 0 };
  /** The room still has the old connection on its list. */
  const stale: Record<SideName, boolean> = { up: false, down: false };

  /** Forgets a connection and everything on it; the next sync builds a new one. */
  function drop(side: SideName, tell: boolean) {
    const pc = pcs[side];
    pcs[side] = null;
    stale[side] = tell && (stale[side] || Boolean(pc));
    if (pc) {
      pc.onconnectionstatechange = null;
      if (side === "down") bytesBefore += lastBytes;
      pc.close();
    }
    if (side === "up") sent.clear();
    else { held.clear(); lastBytes = 0; showMedia(); }
  }

  function connection(side: SideName): RTCPeerConnection {
    const existing = pcs[side];
    if (existing) return existing;
    const pc = new RTCPeerConnection({ iceServers: ice, bundlePolicy: "max-bundle" });
    let timer: ReturnType<typeof setTimeout> | undefined;
    pc.onconnectionstatechange = () => {
      clearTimeout(timer);
      if (pc.connectionState === "connected") failures[side] = 0;
      if (pc.connectionState === "failed") restart(side, pc);
      if (pc.connectionState === "disconnected") timer = setTimeout(() => restart(side, pc), 6_000);
    };
    pcs[side] = pc;
    return pc;
  }
  /** A browser can't describe a connection that carries nothing, so that one is closed instead. */
  async function emptied(side: SideName) {
    drop(side, true);
    await rpc("reset", { side });
    stale[side] = false;
  }
  function restart(side: SideName, pc: RTCPeerConnection | null) {
    if (pcs[side] !== pc) return;
    drop(side, true);
    setTimeout(() => run(side), Math.min(15_000, 500 * 2 ** failures[side]++));
  }

  /** One change at a time per connection, and never more than one waiting. */
  function run(side: SideName) {
    if (again[side]) return;
    again[side] = true;
    queues[side] = queues[side].then(async () => {
      again[side] = false;
      if (state.status !== "in") return;
      try {
        if (stale[side]) { await rpc("reset", { side }); stale[side] = false; }
        await (side === "up" ? syncUp() : syncDown());
      } catch (error) {
        if (state.status !== "in") { drop(side, true); return; }
        console.warn("Live video starts again", { side, message: error instanceof Error ? error.message : "unknown" });
        restart(side, pcs[side]);
      }
    });
  }
  const sync = () => { run("up"); run("down"); };

  // ---------- Sending ----------

  const sent = new Map<Kind, { transceiver: RTCRtpTransceiver; track: MediaStreamTrack }>();
  let mic: MediaStreamTrack | null = null;
  let screenSound: MediaStreamTrack | null = null;
  let music = false;
  const chosen: { mic?: string; cam?: string } = {};
  let facing: "user" | "environment" = "user";

  async function syncUp() {
    const want = new Map<Kind, MediaStreamTrack>();
    // Once sent, a silent microphone stays connected, so speaking again is instant.
    if (mic && (state.mic || sent.has("mic")) && may("mic")) want.set("mic", mic);
    if (state.cam && may("cam")) want.set("cam", state.cam);
    if (state.screen && may("screen")) {
      want.set("screen", state.screen);
      if (screenSound) want.set("sound", screenSound);
    }
    const gone = [...sent].filter(([kind]) => !want.has(kind));
    if (gone.length) await unpublish(gone.map(([kind]) => kind));
    for (const [kind, track] of want) {
      const now = sent.get(kind);
      if (now && now.track !== track) { await now.transceiver.sender.replaceTrack(track); now.track = track; }
    }
    const fresh = [...want].filter(([kind]) => !sent.has(kind));
    if (fresh.length) await publish(fresh);
  }

  async function publish(tracks: [Kind, MediaStreamTrack][]) {
    const pc = connection("up");
    const quality = state.room!.quality;
    const made = tracks.map(([kind, track]) => {
      const layers = kind === "cam" ? cameraLayers(track, isHost(), quality) : kind === "screen" ? screenLayers(Boolean(screenSound)) : null;
      const transceiver = pc.addTransceiver(track, { direction: "sendonly", ...(layers ? { sendEncodings: layers } : {}) });
      return { kind, track, transceiver, layers: kind === "cam" ? layers!.map((l) => l.rid!) : [] };
    });
    await pc.setLocalDescription(await pc.createOffer());
    const { sdp } = await rpc<{ sdp?: string }>("publish", { sdp: pc.localDescription!.sdp, tracks: made.map((m) => ({ kind: m.kind, mid: m.transceiver.mid, layers: m.layers })) });
    if (!sdp) throw new Error("No answer from the video server.");
    await pc.setRemoteDescription({ type: "answer", sdp: tuneOpus(sdp, music || Boolean(screenSound)) });
    for (const { kind, track, transceiver } of made) sent.set(kind, { transceiver, track });
    void announce(pc, made.map((m) => m.kind));
  }
  /** Others may ask for a track only once data flows, or they would get an empty one. */
  async function announce(pc: RTCPeerConnection, kinds: Kind[]) {
    const flows = async (kind: Kind) => {
      const report = await sent.get(kind)?.transceiver.sender.getStats();
      return [...report?.values() ?? []].some((s: { type: string; bytesSent?: number }) => s.type === "outbound-rtp" && (s.bytesSent ?? 0) > 0);
    };
    for (let i = 0; i < 80; i += 1) {
      if (pcs.up !== pc) return;
      const here = kinds.filter((kind) => sent.has(kind));
      if (!here.length) return;
      if ((await Promise.all(here.map(flows))).every(Boolean)) {
        try { await rpc("live", { kinds: here }); } catch { restart("up", pc); }
        return;
      }
      await pause(150);
    }
    restart("up", pc);
  }
  async function unpublish(kinds: Kind[]) {
    const pc = pcs.up;
    if (!pc) return;
    if (kinds.length === sent.size) {
      if (kinds.includes("mic")) send({ type: "mic", on: false });
      return emptied("up");
    }
    const mids = kinds.map((kind) => sent.get(kind)!.transceiver.mid);
    for (const kind of kinds) { sent.get(kind)!.transceiver.stop(); sent.delete(kind); }
    await pc.setLocalDescription(await pc.createOffer());
    const { sdp } = await rpc<{ sdp: string | null }>("unpublish", { kinds, mids, sdp: pc.localDescription!.sdp });
    if (!sdp) throw new Error("No answer from the video server.");
    await pc.setRemoteDescription({ type: "answer", sdp });
  }

  // ---------- Receiving ----------

  const held = new Map<string, { id: string; kind: Kind; v: string; rid: string; mid: string; transceiver: RTCRtpTransceiver }>();
  /** The pictures on screen, with their height in real pixels. */
  let watched = new Map<string, { height: number; until: number }>();
  const views = new Map<string, { key: string; height: number }[]>();
  const misses = new Map<string, number>();

  function wanted() {
    const list: { key: string; id: string; kind: Kind; v: string; rid: string }[] = [];
    const room = state.room!;
    const me = { host: isHost() };
    let voices = 0;
    for (const person of [...state.people].sort((a, b) => Number(b.host) - Number(a.host))) {
      if (person.id === state.you || person.waiting) continue;
      for (const [kind, track] of Object.entries(person.tracks) as [Kind, { v: string; layers: string[] }][]) {
        if (!mayWatch(room, me, person, kind)) continue;
        const key = mediaKey(person.id, kind);
        if (kind === "mic" || kind === "sound") {
          if (voices++ < MAX_VOICES) list.push({ key, id: person.id, kind, v: track.v, rid: "" });
          continue;
        }
        const seen = watched.get(key);
        if (seen && seen.until > Date.now()) list.push({ key, id: person.id, kind, v: track.v, rid: bestLayer(track.layers, seen.height, person.host, room.quality) });
      }
    }
    return list;
  }

  async function syncDown() {
    let want = wanted();
    const keep = new Map(want.map((w) => [w.key, w]));
    const old = [...held].filter(([key, h]) => keep.get(key)?.v !== h.v);
    if (old.length && old.length === held.size) {
      await emptied("down");
      want = wanted();
    } else if (old.length) {
      const pc = pcs.down!;
      for (const [key, h] of old) { h.transceiver.stop(); held.delete(key); }
      showMedia();
      await pc.setLocalDescription(await pc.createOffer());
      const { sdp } = await rpc<{ sdp: string | null }>("drop", { mids: old.map(([, h]) => h.mid), sdp: pc.localDescription!.sdp });
      if (!sdp) throw new Error("No answer from the video server.");
      await pc.setRemoteDescription({ type: "answer", sdp });
      want = wanted();
    }
    const fresh = want.filter((w) => !held.has(w.key));
    for (let i = 0; i < fresh.length; i += PULL_AT_ONCE) await pull(fresh.slice(i, i + PULL_AT_ONCE));
    const moved = want.filter((w) => { const h = held.get(w.key); return h && w.rid && h.rid !== w.rid; });
    if (moved.length) {
      await rpc("layer", { tracks: moved.map((w) => ({ mid: held.get(w.key)!.mid, rid: w.rid })) });
      for (const w of moved) held.get(w.key)!.rid = w.rid;
    }
  }

  async function pull(list: ReturnType<typeof wanted>) {
    const pc = connection("down");
    const answer = await rpc<{ sdp?: string | null; tracks: { id: string; kind: Kind; v: string; mid: string | null }[] }>("pull", { tracks: list.map(({ id, kind, v, rid }) => ({ id, kind, v, rid })) });
    if (answer.sdp) {
      await pc.setRemoteDescription({ type: "offer", sdp: answer.sdp });
      const reply = await pc.createAnswer();
      await pc.setLocalDescription({ type: "answer", sdp: tuneOpus(reply.sdp ?? "", true) });
      await rpc("answer", { sdp: pc.localDescription!.sdp });
    }
    let missing = false;
    for (const w of list) {
      const got = answer.tracks.find((t) => t.id === w.id && t.kind === w.kind);
      const transceiver = got?.mid ? pc.getTransceivers().find((t) => t.mid === got.mid) : undefined;
      if (got && transceiver) {
        held.set(w.key, { id: w.id, kind: w.kind, v: got.v, rid: w.rid, mid: got.mid!, transceiver });
        misses.delete(w.key);
      } else {
        const n = (misses.get(w.key) ?? 0) + 1;
        misses.set(w.key, n);
        missing ||= n < 6;
      }
    }
    showMedia();
    if (missing) setTimeout(() => run("down"), 1_500);
  }
  function showMedia() {
    const media = new Map([...held].map(([key, h]) => [key, h.transceiver.receiver.track]));
    if (media.size !== state.media.size || [...media].some(([key, track]) => state.media.get(key) !== track)) set({ media });
  }

  // ---------- Who is talking, and how much was received ----------

  const spoke = new Map<string, { at: number; level: number }>();
  let measuring = false;
  function listen() {
    const now = Date.now();
    const mics = [...held.values()].filter((h) => h.kind === "mic");
    let unknown = false;
    for (const h of mics) {
      const source = h.transceiver.receiver.getSynchronizationSources()[0];
      if (!source || performance.timeOrigin + source.timestamp <= now - 1_000) continue;
      if (typeof source.audioLevel !== "number") unknown = true;
      else if (source.audioLevel > 0.015) spoke.set(h.id, { at: now, level: source.audioLevel });
    }
    // The level comes with the sound only if the video server passes it on. Otherwise the browser measures it.
    if (unknown && !measuring) {
      measuring = true;
      void pcs.down?.getStats().then((report) => report.forEach((s: { type: string; mid?: string; audioLevel?: number }) => {
        const from = s.type === "inbound-rtp" && (s.audioLevel ?? 0) > 0.015 ? mics.find((h) => h.mid === s.mid) : undefined;
        if (from) spoke.set(from.id, { at: Date.now(), level: s.audioLevel! });
      })).catch(() => undefined).finally(() => { measuring = false; });
    }
    const speaking = [...spoke].filter(([, s]) => s.at > now - 1_200).sort(([, a], [, b]) => b.level - a.level).map(([id]) => id);
    // The order only matters when somebody starts or stops.
    if (speaking.length !== state.speaking.length || speaking.some((id) => !state.speaking.includes(id))) set({ speaking });
  }

  let bytesBefore = 0;
  let lastBytes = 0;
  let reported = 0;
  async function reportBytes() {
    const report = await pcs.down?.getStats().catch(() => null);
    if (report) {
      let transport = 0;
      let media = 0;
      report.forEach((s: { type: string; bytesReceived?: number }) => {
        if (s.type === "transport") transport += s.bytesReceived ?? 0;
        if (s.type === "inbound-rtp") media += s.bytesReceived ?? 0;
      });
      lastBytes = Math.max(lastBytes, transport, media);
    }
    const total = bytesBefore + lastBytes;
    if (total > reported) { send({ type: "bytes", n: total - reported }); reported = total; }
  }

  // ---------- This device ----------

  function mute() {
    if (mic) mic.enabled = false;
    if (state.mic) set({ mic: false });
  }
  function stopCam() { state.cam?.stop(); if (state.cam) set({ cam: null }); }
  function stopScreen() {
    screenSound?.stop();
    screenSound = null;
    if (state.screen) { state.screen.onended = null; state.screen.stop(); set({ screen: null }); }
  }
  async function openMic(): Promise<boolean> {
    if (mic?.readyState === "live") return true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: {
        ...(chosen.mic ? { deviceId: { ideal: chosen.mic } } : {}), echoCancellation: true,
        // These two treat music as noise and cut it out.
        noiseSuppression: !music, autoGainControl: !music, ...(music ? { channelCount: 2 } : {}),
      } });
      const old = mic;
      mic = stream.getAudioTracks()[0]!;
      mic.enabled = state.mic;
      old?.stop();
      const track = mic;
      track.onended = () => { if (mic === track) { mic = null; mute(); notify("The microphone was unplugged."); } };
      return true;
    } catch (error) {
      notify(deviceProblem(error, "microphone"));
      return false;
    }
  }
  /** Big enough for the class's quality and no bigger, so phones stay cool. */
  function cameraSize() {
    const height = !isHost() ? 540 : state.room?.quality === "high" ? 1080 : state.room?.quality === "saver" ? 360 : 720;
    return { width: { ideal: Math.round(height * 16 / 9) }, height: { ideal: height }, frameRate: { ideal: isHost() ? 30 : 24 } };
  }
  function fitCamera() { void state.cam?.applyConstraints(cameraSize()).catch(() => undefined); }
  async function openCam(): Promise<boolean> {
    try {
      // Phones cannot open the second camera while the first is running.
      state.cam?.stop();
      const stream = await navigator.mediaDevices.getUserMedia({ video: { ...(chosen.cam ? { deviceId: { ideal: chosen.cam } } : { facingMode: facing }), ...cameraSize() } });
      const track = stream.getVideoTracks()[0]!;
      track.contentHint = "motion";
      track.onended = () => { if (state.cam === track) { set({ cam: null }); sync(); notify("The camera was unplugged."); } };
      if ((state.status as MeetingStatus) === "closed") { track.stop(); return false; }
      set({ cam: track });
      return true;
    } catch (error) {
      if (state.cam) set({ cam: null });
      notify(deviceProblem(error, "camera"));
      return false;
    }
  }

  const wake = () => {
    if (document.visibilityState === "visible" && !socket && (state.status === "reconnecting" || state.status === "connecting")) { attempt = 0; void connect(); }
  };
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("online", wake);
  // Closing the page should not look like a lost connection to the others.
  const bye = () => { if (state.status !== "closed") send({ type: "leave" }); };
  window.addEventListener("pagehide", bye);

  options.onChange(state);
  return {
    get state() { return state; },
    join() {
      if (state.status !== "ready") return;
      set({ status: "connecting" });
      void connect();
    },
    async setMic(on: boolean) {
      if (on && state.status === "in" && !may("mic")) return notify("The host has switched microphones off. Raise your hand to speak.");
      if (on && !await openMic()) return;
      if (mic) mic.enabled = on;
      set({ mic: on });
      send({ type: "mic", on });
      sync();
    },
    async setCam(on: boolean) {
      if (on && state.status === "in" && !may("cam")) return notify("The host has switched cameras off for students.");
      if (on) await openCam();
      else stopCam();
      sync();
    },
    async setScreen(on: boolean) {
      if (!on) { stopScreen(); return sync(); }
      if (!may("screen")) return notify("Only hosts can share a screen here.");
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30 }, height: { max: 1080 } }, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
        stopScreen();
        const track = stream.getVideoTracks()[0]!;
        screenSound = stream.getAudioTracks()[0] ?? null;
        // Shared with sound it is most likely a video; otherwise sharp text matters more.
        track.contentHint = screenSound ? "motion" : "detail";
        track.onended = () => { stopScreen(); sync(); };
        set({ screen: track });
      } catch (error) {
        if ((error as { name?: string }).name !== "NotAllowedError") notify("The screen could not be shared.");
      }
      sync();
    },
    /** Another microphone or camera. */
    async useDevice(kind: "mic" | "cam", id: string) {
      chosen[kind] = id;
      if (kind === "mic" && mic) { mic.onended = null; mic.stop(); mic = null; if (await openMic()) sync(); }
      if (kind === "cam" && state.cam && await openCam()) sync();
    },
    async flipCamera() {
      delete chosen.cam;
      facing = facing === "user" ? "environment" : "user";
      if (state.cam && await openCam()) sync();
    },
    get facing() { return facing; },
    get music() { return music; },
    /** Keeps music as it is instead of filtering it out like noise. */
    async setMusic(on: boolean) {
      music = on;
      if (mic) {
        mic.onended = null;
        mic.stop();
        mic = null;
        // The sound settings are agreed when the track is first sent.
        if (sent.has("mic") && pcs.up) { queues.up = queues.up.then(() => (sent.has("mic") ? unpublish(["mic"]) : undefined)).catch(() => restart("up", pcs.up)); }
        if (state.mic) await openMic();
      }
      set({});
      sync();
    },
    /** Which pictures are on screen, and how tall in real pixels. The recording asks for its own. */
    watch(list: { key: string; height: number }[], who: "screen" | "recording" = "screen") {
      views.set(who, list);
      const now = Date.now();
      const next = new Map<string, { height: number; until: number }>();
      for (const { key, height } of [...views.values()].flat()) next.set(key, { height: Math.max(height, next.get(key)?.height ?? 0), until: Infinity });
      let lingers = false;
      for (const [key, seen] of watched) {
        if (next.has(key)) continue;
        const until = Math.min(seen.until, now + LINGER_MS);
        if (until > now) { next.set(key, { ...seen, until }); lingers = true; }
      }
      watched = next;
      run("down");
      if (lingers) setTimeout(() => run("down"), LINGER_MS + 50);
    },
    hand: (up: boolean) => send({ type: "hand", up }),
    react: (emoji: string) => send({ type: "react", emoji }),
    say: (text: string) => send({ type: "chat", text }),
    host: (command: HostCommand) => send({ type: "host", ...command }),
    /** The microphone as it is sent, for the recording. */
    get voice() { return mic; },
    get screenSound() { return screenSound; },
    notify,
    async leave() {
      if (state.status === "in") await Promise.race([reportBytes(), pause(300)]);
      send({ type: "leave" });
      finish(0, null);
    },
    dispose() {
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      window.removeEventListener("pagehide", bye);
      send({ type: "leave" });
      finish(0, null);
    },
  };
}
export type MeetingEngine = ReturnType<typeof createMeeting>;
