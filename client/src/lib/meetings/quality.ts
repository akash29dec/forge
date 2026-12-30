import type { MeetingQuality } from "./types";

/**
 * Picture sizes and sound settings. A camera is sent in up to three sizes at once (a: full,
 * b: half, c: quarter) and each viewer receives one, so a small tile costs little data.
 */
const HOST: Record<MeetingQuality, { height: number; bitrates: number[] }> = {
  saver: { height: 360, bitrates: [450_000, 120_000] },
  standard: { height: 720, bitrates: [1_500_000, 450_000, 130_000] },
  high: { height: 1080, bitrates: [2_500_000, 600_000, 150_000] },
};
const STUDENT = { height: 540, bitrates: [800_000, 250_000, 80_000] };
const plan = (host: boolean, quality: MeetingQuality) => (host ? HOST[quality] : quality === "saver" ? HOST.saver : STUDENT);

export function cameraLayers(track: MediaStreamTrack, host: boolean, quality: MeetingQuality): RTCRtpEncodingParameters[] {
  const { height, bitrates } = plan(host, quality);
  const { width: w = 1280, height: h = 720 } = track.getSettings();
  // A phone held upright gives a tall picture; its short side counts.
  const shrink = Math.max(1, Math.min(w, h) / height);
  return bitrates.map((maxBitrate, i) => ({
    rid: "abc"[i]!, maxBitrate, scaleResolutionDownBy: shrink * 2 ** i, maxFramerate: i === 2 ? 15 : host ? 30 : 24,
  }));
}
export function screenLayers(video: boolean): RTCRtpEncodingParameters[] {
  return [{ maxBitrate: video ? 2_500_000 : 1_500_000, maxFramerate: video ? 30 : 10 }];
}

/** The smallest size that still looks sharp at `height` real pixels. */
export function bestLayer(layers: string[], height: number, host: boolean, quality: MeetingQuality): string {
  if (layers.length < 2) return layers[0] ?? "";
  const full = plan(host, quality).height;
  let best = 0;
  for (let i = 1; i < layers.length; i += 1) if (height <= (full / 2 ** i) * 1.25) best = i;
  return layers[best]!;
}

/**
 * Sound settings the browser does not offer an API for. Speech pauses cost nothing (`usedtx`),
 * while music gets both channels and a higher bitrate.
 */
export function tuneOpus(sdp: string, music: boolean): string {
  const type = /a=rtpmap:(\d+) opus\/48000/i.exec(sdp)?.[1];
  if (!type) return sdp;
  const extra = music ? { stereo: "1", "sprop-stereo": "1", maxaveragebitrate: "128000", usedtx: "0" } : { usedtx: "1" };
  const line = new RegExp(`a=fmtp:${type} ([^\\r\\n]*)`, "g");
  if (!line.test(sdp)) return sdp.replace(new RegExp(`(a=rtpmap:${type} [^\\r\\n]*)`, "g"), `$1\r\na=fmtp:${type} ${Object.entries(extra).map((e) => e.join("=")).join(";")}`);
  return sdp.replace(line, (_, held: string) => {
    const values = Object.fromEntries(held.split(";").map((part) => part.trim().split("=") as [string, string]));
    return `a=fmtp:${type} ${Object.entries({ ...values, ...extra }).map((e) => e.join("=")).join(";")}`;
  });
}
