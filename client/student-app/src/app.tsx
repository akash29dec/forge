import { useEffect, useRef, useState } from "react";
import { CalendarDays, Home as HomeIcon, IndianRupee, RefreshCw, Sparkles, User, WifiOff } from "lucide-react";
import type { AppSettings } from "@/lib/student-app/config";
import { Animation, SPEED } from "./components";
import { hideSplash, isNative, matchStatusBar, onBackButton, onResume } from "./lib/native";
import { isPreview } from "./lib/preview";
import { goBack, hrefFor, parseRoute, useHash, type Screen } from "./lib/route";
import { setState, sync, syncIfStale, useApp, type AppData } from "./lib/store";
import { applyTheme, savedTheme, useStill } from "./lib/theme";
import { useAppUpdate } from "./lib/update";
import { Classes, EventDetail, Events, Fees, Home, Profile } from "./screens";
import { Logo, SignIn } from "./sign-in";

const TABS: { screen: Screen; label: string; icon: typeof HomeIcon }[] = [
  { screen: "home", label: "Home", icon: HomeIcon },
  { screen: "classes", label: "Classes", icon: CalendarDays },
  { screen: "events", label: "Events", icon: Sparkles },
  { screen: "fees", label: "Fees", icon: IndianRupee },
  { screen: "profile", label: "Profile", icon: User },
];

function useClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, 30_000);
    const stop = onResume(tick);
    return () => { clearInterval(timer); stop(); };
  }, []);
  return now;
}

/** The admin's opening animation, once per launch and never longer than two seconds. */
function Opening({ data, settings, onDone }: { data: AppData; settings: AppSettings; onDone: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDone, 1600);
    return () => clearTimeout(timer);
  }, [onDone]);
  return (
    <button type="button" className="opening bg-brand" onClick={onDone} aria-label="Skip opening animation">
      <Animation name={settings.motion.opening!} speed={SPEED[settings.motion.speed]} className="opening-animation" />
      <Logo brand={data.brand} />
      <strong>{data.brand?.name}</strong>
    </button>
  );
}

export function App() {
  const data = useApp();
  const route = parseRoute(useHash());
  const now = useClock();
  const still = useStill();
  const update = useAppUpdate();
  const [opened, setOpened] = useState(isPreview());
  const [signingIn, setSigningIn] = useState(false);
  const page = useRef<HTMLElement>(null);
  const palette = data.brand?.palette;
  const [finishOpening] = useState(() => () => setOpened(true));

  const [paint] = useState(() => (colors: readonly string[]) => matchStatusBar(applyTheme(colors, savedTheme())));
  useEffect(() => {
    paint(palette ?? []);
    const media = matchMedia("(prefers-color-scheme: dark)");
    const change = () => paint(palette ?? []);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, [paint, palette]);

  useEffect(() => { if (data.brand) document.title = data.brand.name; }, [data.brand]);
  useEffect(() => { if (data.phase !== "starting") hideSplash(); }, [data.phase]);
  useEffect(() => onBackButton(goBack), []);
  useEffect(() => {
    if (isPreview()) return;
    const online = () => { setState({ online: true }); syncIfStale(); };
    const offline = () => setState({ online: false });
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    const stop = onResume(syncIfStale);
    return () => { window.removeEventListener("online", online); window.removeEventListener("offline", offline); stop(); };
  }, []);
  // Each screen starts at its top.
  useEffect(() => { page.current?.scrollTo(0, 0); }, [route.screen, route.id]);

  if (data.phase === "starting") return null;
  if (data.phase !== "ready" || !data.me || !data.content || signingIn) {
    return (
      <SignIn
        brand={data.brand}
        newPassword={data.phase === "new-password"}
        onCancel={signingIn && data.phase === "ready" && data.needsSignIn ? () => setSigningIn(false) : undefined}
      />
    );
  }

  const { me, content } = data;
  const props = { data, me, content, now };
  const showOpening = !opened && !still && Boolean(content.settings.motion.opening);
  return (
    <>
      <main ref={page} className="page">
        {!data.online ? <p className="strip" role="status"><WifiOff size={16} aria-hidden="true" />Offline. Showing your saved information.</p> : null}
        {data.needsSignIn ? <p className="strip"><span>Sign in again to get updates.</span><button type="button" onClick={() => setSigningIn(true)}>Sign in</button></p> : null}
        {update ? <p className="strip"><span>A new version is ready.</span><button type="button" onClick={update}>Update</button></p> : null}
        {data.notice ? <p className="strip" role="status"><span>{data.notice}</span><button type="button" onClick={() => setState({ notice: null })}>OK</button></p> : null}
        {route.screen === "home" ? <Home {...props} />
          : route.screen === "classes" ? <Classes {...props} />
            : route.screen === "events" ? (route.id ? <EventDetail key={route.id} {...props} id={route.id} /> : <Events {...props} />)
              : route.screen === "fees" ? <Fees {...props} />
                : <Profile {...props} onTheme={() => paint(palette ?? [])} />}
        {!isPreview() ? (
          <button type="button" className="refresh" disabled={data.syncing} onClick={() => void sync({ manual: true })}>
            <RefreshCw size={16} aria-hidden="true" className={data.syncing ? "spin" : ""} />{data.syncing ? "Updating…" : "Refresh"}
          </button>
        ) : null}
      </main>
      <nav className="tabs" aria-label="Main">
        {TABS.map(({ screen, label, icon: Icon }) => (
          <a key={screen} href={hrefFor(screen)} aria-current={route.screen === screen ? "page" : undefined}><Icon size={22} aria-hidden="true" />{label}</a>
        ))}
      </nav>
      {showOpening ? <Opening data={data} settings={content.settings} onDone={finishOpening} /> : null}
      {!isNative && !isPreview() ? <InstallHint /> : null}
    </>
  );
}

const HINT_KEY = "forge.student.install-hint";
/** iPhones have no install button, so say how once. */
function InstallHint() {
  const [show, setShow] = useState(() => {
    const iphone = /iPhone|iPad/.test(navigator.userAgent);
    const installed = matchMedia("(display-mode: standalone)").matches;
    try { return iphone && !installed && !localStorage.getItem(HINT_KEY); } catch { return false; }
  });
  if (!show) return null;
  return (
    <div className="install card" role="note">
      <p><b>Keep this app on your phone.</b> In Safari, tap Share, then &ldquo;Add to Home Screen&rdquo;.</p>
      <button type="button" className="text-button" onClick={() => { try { localStorage.setItem(HINT_KEY, "1"); } catch { /* private window */ } setShow(false); }}>Got it</button>
    </div>
  );
}
