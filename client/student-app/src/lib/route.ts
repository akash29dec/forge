import { useSyncExternalStore } from "react";
import { APP_SCREENS } from "@/lib/student-app/config";

export type Screen = (typeof APP_SCREENS)[number]["key"];
export interface Route { screen: Screen; id: string | null }

export function parseRoute(hash: string): Route {
  const [screen, id] = hash.replace(/^#\/?/, "").split("/");
  const known = APP_SCREENS.find((s) => s.key === screen)?.key ?? "home";
  return { screen: known, id: id ? decodeURIComponent(id) : null };
}

const subscribe = (listener: () => void) => {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
};
export const useHash = () => useSyncExternalStore(subscribe, () => location.hash);

export const hrefFor = (screen: Screen, id?: string) => `#/${screen}${id ? `/${encodeURIComponent(id)}` : ""}`;

/** One step back inside the app. False on the home screen, where back leaves the app. */
export function goBack(): boolean {
  const { screen, id } = parseRoute(location.hash);
  if (screen === "home" && !id) return false;
  location.hash = id ? hrefFor(screen) : hrefFor("home");
  return true;
}
