"use client";

import React, { useCallback, useEffect, useRef } from "react";
import type { AppBrand, AppContent, ThemeChoice } from "@/lib/student-app/config";

function show(target: Window, screen: string) {
  target.location.hash = `#/${screen}`;
}

/** The real student app in a frame, drawing the unsaved design with a made-up student. */
export function PhonePreview({ brand, content, screen, theme }: { brand: AppBrand; content: AppContent; screen: string; theme: ThemeChoice | null }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const latest = useRef({ brand, content, theme });
  const ready = useRef(false);

  const send = useCallback(() => {
    if (ready.current) frame.current?.contentWindow?.postMessage({ type: "forge-preview", ...latest.current }, window.location.origin);
  }, []);

  useEffect(() => {
    latest.current = { brand, content, theme };
    const timer = setTimeout(send, 150);
    return () => clearTimeout(timer);
  }, [brand, content, theme, send]);

  useEffect(() => {
    const listen = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return;
      if ((event.data as { type?: string } | null)?.type !== "forge-preview-ready") return;
      ready.current = true;
      send();
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [send]);

  useEffect(() => {
    const target = frame.current?.contentWindow;
    if (ready.current && target) show(target, screen);
  }, [screen]);

  return (
    <div className="mx-auto w-full max-w-[360px] rounded-[36px] border-8 border-[#16161C] bg-[#16161C] shadow-xl">
      <iframe ref={frame} title="Student app preview" src="/app/?preview=1" className="block h-[640px] w-full rounded-[28px] bg-[var(--color-bg-canvas)]" />
    </div>
  );
}
