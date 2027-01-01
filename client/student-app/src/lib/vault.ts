import { registerPlugin } from "@capacitor/core";
import { importKey } from "@/lib/courses/cipher";
import { fromBase64, toBase64 } from "@/lib/courses/shared";
import { isNative } from "./native";

/** Android's own key store (android/app/src/main/java/.../CourseVaultPlugin.java). */
interface CourseVault {
  seal: (input: { value: string }) => Promise<{ value: string }>;
  open: (input: { value: string }) => Promise<{ value: string }>;
  forget: () => Promise<void>;
  secure: (input: { on: boolean }) => Promise<void>;
  saveStart: (input: { name: string; mime: string }) => Promise<{ value: string }>;
  saveAppend: (input: { id: string; data: string }) => Promise<void>;
  saveEnd: (input: { id: string; ok: boolean }) => Promise<void>;
}
const vault = registerPlugin<CourseVault>("CourseVault");

/**
 * The key of a saved lesson, locked. On Android it is encrypted with a key that
 * never leaves the phone's key store. Browsers and iPhones have no such store for
 * web apps; there the browser keeps a key that scripts can use but not read.
 */
export type LockedKey = { sealed: string } | { key: CryptoKey };

export async function lockKey(raw: string): Promise<LockedKey> {
  return isNative ? { sealed: (await vault.seal({ value: raw })).value } : { key: await importKey(fromBase64(raw), "decrypt") };
}
export async function unlockKey(locked: LockedKey): Promise<CryptoKey> {
  return "key" in locked ? locked.key : importKey(fromBase64((await vault.open({ value: locked.sealed })).value), "decrypt");
}
export const forgetKeys = async () => { if (isNative) await vault.forget(); };

/** No screenshots or screen recording while a lesson is on the screen. Only Android can do this. */
export const guardScreen = (on: boolean) => { if (isNative) void vault.secure({ on }).catch(() => undefined); };

const SLICE = 768 * 1024;

/**
 * Puts a copy of a course file outside the app, where the student can find and
 * share it: the Download folder on Android, the usual download elsewhere.
 * Resolves with where it went.
 */
export async function saveToDevice(file: Blob, name: string): Promise<string> {
  const clean = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim().slice(0, 100) || "file";
  if (!isNative) {
    // An iPhone Home Screen app cannot download; its share sheet has "Save to Files".
    const shared = new File([file], clean, { type: file.type });
    if (/iPhone|iPad/.test(navigator.userAgent) && navigator.canShare?.({ files: [shared] })) {
      await navigator.share({ files: [shared] }).catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
      });
      return "Choose “Save to Files” to keep it.";
    }
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = clean;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    return "Saved to your downloads.";
  }
  const { value: id } = await vault.saveStart({ name: clean, mime: file.type || "application/octet-stream" });
  try {
    for (let at = 0; at < file.size; at += SLICE) await vault.saveAppend({ id, data: toBase64(new Uint8Array(await file.slice(at, at + SLICE).arrayBuffer())) });
    await vault.saveEnd({ id, ok: true });
  } catch (error) {
    await vault.saveEnd({ id, ok: false }).catch(() => undefined);
    throw error;
  }
  return "Saved to the Download folder of this phone.";
}
