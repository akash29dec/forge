import { ALL_FORMATS, BlobSource, BufferTarget, canEncodeVideo, CanvasSink, Conversion, getFirstEncodableAudioCodec, Input, Mp4OutputFormat, Output, Quality, type InputVideoTrack } from "mediabunny";
import type { PrepareOptions } from "./compress";
import { draw } from "./draw";
import { cleanMp4 } from "./metadata";
import { alreadySmall, AUDIO_BITRATE, MAX_VIDEO_BYTES, planVideo, tooBig } from "./plan";

const ISO_VIDEO = /^(ftyp|wide|moov)$/;
const WEBM = 0x1a45dfa3;

/** The original without its hidden details, if other devices can be expected to play it. */
async function originalVideo(file: File): Promise<Blob | null> {
  const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  if (head.length < 12) return null;
  if (ISO_VIDEO.test(String.fromCharCode(...head.subarray(4, 8)))) return cleanMp4(file);
  const webm = new DataView(head.buffer).getUint32(0) === WEBM && String.fromCharCode(...head).includes("webm");
  return webm ? new Blob([file], { type: "video/webm" }) : null;
}

export async function prepareVideo(file: File, { hd, signal, onProgress }: PrepareOptions): Promise<{ blob: Blob; poster: Blob | null }> {
  if (hd && file.size > MAX_VIDEO_BYTES) throw new Error(tooBig(file.size, MAX_VIDEO_BYTES, true));
  const awake = await keepAwake();
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack().catch(() => null);
    if (hd) {
      const blob = await originalVideo(file);
      if (!blob) throw new Error("HD works with MP4, MOV and WebM videos. Turn HD off to convert this one.");
      return { blob, poster: track ? await still(track) : null };
    }
    if (!track) throw new Error("This file could not be read as a video.");
    const { averagePacketRate } = await track.computePacketStats(120);
    const source = {
      width: await track.getDisplayWidth(), height: await track.getDisplayHeight(), frameRate: averagePacketRate,
      durationSeconds: await input.computeDuration(), bytes: file.size,
    };
    const plan = planVideo(source);
    const plays = (await track.getCodec()) === "avc";
    if (plays && alreadySmall(source, plan)) {
      const blob = await originalVideo(file);
      if (blob?.type === "video/mp4") return { blob, poster: await still(track) };
    }
    if (plan.estimatedBytes > MAX_VIDEO_BYTES) throw new Error(tooBig(plan.estimatedBytes, MAX_VIDEO_BYTES, false));

    const quality = new Quality({ bitrate: plan.videoBitrate });
    const size = { width: plan.width, height: plan.height, quality };
    // The phone's or computer's own video chip first: fast, and easy on the battery.
    const hardware = await canEncodeVideo("avc", { ...size, hardwareAcceleration: "prefer-hardware" });
    if (!hardware && !await canEncodeVideo("avc", size)) {
      throw new Error("This browser can't shrink videos. Update it, use Chrome, Edge or Safari, or turn on HD to send the original.");
    }
    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
    const sound = await input.getPrimaryAudioTrack();
    const conversion = await Conversion.init({
      input, output, tags: {},
      video: (candidate) => (candidate.id === track.id ? {
        ...size, fit: "fill", codec: "avc", forceTranscode: true, keyFrameInterval: 4,
        hardwareAcceleration: hardware ? "prefer-hardware" : "no-preference", ...(plan.frameRate ? { frameRate: plan.frameRate } : {}),
      } : { discard: true }),
      // Sound that every phone plays is copied as it is; only heavy or unusual sound is made anew.
      audio: async (candidate) => {
        if (candidate.id !== sound?.id) return { discard: true };
        const light = (await candidate.getCodec()) === "aac" && (await candidate.computePacketStats(100)).averageBitrate <= 200_000;
        if (light) return {};
        const codec = await getFirstEncodableAudioCodec(["aac", "opus"]);
        return codec ? { codec, quality: new Quality({ bitrate: AUDIO_BITRATE }), numberOfChannels: Math.min(2, await candidate.getNumberOfChannels()) } : {};
      },
    });
    if (!conversion.utilizedTracks.some((used) => used.id === track.id)) {
      throw new Error("This device can't open this kind of video. Send it from the phone that recorded it, or turn on HD to send the original.");
    }
    if (sound && !conversion.utilizedTracks.some((used) => used.id === sound.id)) {
      throw new Error("The sound of this video can't be converted in this browser. Turn on HD to send the original.");
    }
    await run(conversion, signal, onProgress);
    const small = new Blob([target.buffer!], { type: "video/mp4" });
    const original = plays && small.size >= file.size ? await originalVideo(file) : null;
    return { blob: original?.type === "video/mp4" ? original : small, poster: await still(track) };
  } finally {
    input.dispose();
    awake();
  }
}

async function run(conversion: Conversion, signal?: AbortSignal, onProgress?: (done: number) => void) {
  const stop = () => void conversion.cancel();
  signal?.addEventListener("abort", stop, { once: true });
  if (onProgress) conversion.onProgress = onProgress;
  try {
    await conversion.execute();
  } catch (error) {
    signal?.throwIfAborted();
    throw new Error("The video could not be shrunk on this device. Try again, or turn on HD to send the original.", { cause: error });
  } finally {
    signal?.removeEventListener("abort", stop);
  }
}

/** A picture from one second in, when there is usually something to see. */
async function still(track: InputVideoTrack): Promise<Blob | null> {
  try {
    const width = await track.getDisplayWidth(), height = await track.getDisplayHeight();
    const scale = Math.min(1, 640 / Math.max(width, height));
    const sink = new CanvasSink(track, { width: Math.round(width * scale), height: Math.round(height * scale), fit: "fill" });
    const start = await track.getFirstTimestamp();
    const frame = await sink.getCanvas(Math.min(start + 1, (start + await track.computeDuration()) / 2));
    return frame ? await draw(frame.canvas, 640, 0.75, "image/webp").then((blob) => (blob.type === "image/webp" ? blob : draw(frame.canvas, 640, 0.75, "image/jpeg"))) : null;
  } catch {
    // Without a still the list shows a plain colour.
    return null;
  }
}

/** Phones pause the work when the screen goes dark. */
async function keepAwake(): Promise<() => void> {
  const lock = await navigator.wakeLock?.request("screen").catch(() => null);
  return () => void lock?.release().catch(() => undefined);
}
