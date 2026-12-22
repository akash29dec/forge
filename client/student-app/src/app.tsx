import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Bell, Menu, WifiOff } from "lucide-react";
import { APP_SCREENS, type AppSettings } from "@/lib/student-app/config";
import { Animation, SPEED } from "./components";
import { isPreview } from "./lib/mode";
import { hideSplash, isNative, matchStatusBar, onBackButton, onResume } from "./lib/native";
import { newestNotice } from "./lib/notices";
import { goBack, hrefFor, parseRoute, useHash } from "./lib/route";
import { setState, syncIfStale, useApp, type AppData } from "./lib/store";
import { applyTheme, useStill } from "./lib/theme";
import { useAppUpdate } from "./lib/update";
import { SideMenu } from "./menu";
import { Attendance, Classes, EventDetail, Events, Fees, Home, Notices, Profile } from "./screens";
import { Logo, SignIn } from "./sign-in";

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

/** Menu or back on the left, the page's name, then notices and the student's own page. */
function TopBar({ title, note, back, onMenu, unread, initials }: {
  title: ReactNode; note?: string; back?: string; onMenu: () => void; unread: boolean; initials: string;
}) {
  return (
    <header className="bar">
      {back ? <a href={back} className="icon-button" aria-label="Back"><ArrowLeft size={24} aria-hidden="true" /></a>
        : <button type="button" className="icon-button" aria-label="Menu" onClick={onMenu}><Menu size={24} aria-hidden="true" /></button>}
      <div className="bar-title"><h1>{title}</h1>{note ? <small>{note}</small> : null}</div>
      <a href={hrefFor("notices")} className="icon-button" aria-label={unread ? "Announcements, new" : "Announcements"}><Bell size={22} aria-hidden="true" />{unread ? <i className="unread" /> : null}</a>
      <a href={hrefFor("profile")} className="avatar" aria-label="Profile">{initials}</a>
    </header>
  );
}

export function App() {
  const data = useApp();
  const hash = useHash();
  const route = parseRoute(hash);
  const now = useClock();
  const still = useStill();
  const update = useAppUpdate();
  const [opened, setOpened] = useState(isPreview());
  const [signingIn, setSigningIn] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const page = useRef<HTMLElement>(null);
  const palette = data.brand?.palette;
  const [finishOpening] = useState(() => () => setOpened(true));

  const theme = data.theme ?? data.content?.settings.look.theme ?? "system";
  useEffect(() => {
    const paint = () => matchStatusBar(applyTheme(palette ?? [], theme));
    paint();
    const media = matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", paint);
    return () => media.removeEventListener("change", paint);
  }, [palette, theme]);

  useEffect(() => { if (data.brand) document.title = data.brand.name; }, [data.brand]);
  useEffect(() => { if (data.phase !== "starting") hideSplash(); }, [data.phase]);
  useEffect(() => onBackButton(() => {
    if (!menuOpen) return goBack();
    setMenuOpen(false);
    return true;
  }), [menuOpen]);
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
  const { student } = me;
  const { menu } = content.settings;
  // A page is called what the academy named its menu line.
  const name = menu.find((m) => m.target === `screen:${route.screen}`)?.label ?? APP_SCREENS.find((s) => s.key === route.screen)!.label;
  const home = route.screen === "home";
  // The App designer opens the menu by going to #/menu.
  const previewMenu = isPreview() && hash === "#/menu";
  const showOpening = !opened && !still && Boolean(content.settings.motion.opening);
  return (
    <>
      <TopBar
        title={home ? `Hi, ${student.firstName}` : name} note={home ? me.branch.name : undefined}
        back={route.screen === "events" && route.id ? hrefFor("events") : undefined} onMenu={() => setMenuOpen(true)}
        unread={newestNotice(content.announcements) > data.seenNotice}
        initials={`${student.firstName[0] ?? ""}${student.lastName[0] ?? ""}`.toUpperCase()}
      />
      <main ref={page} className="page">
        {!data.online ? <p className="strip" role="status"><WifiOff size={16} aria-hidden="true" />Offline. Showing your saved information.</p> : null}
        {data.needsSignIn ? <p className="strip"><span>Sign in again to get updates.</span><button type="button" onClick={() => setSigningIn(true)}>Sign in</button></p> : null}
        {update ? <p className="strip"><span>A new version is ready.</span><button type="button" onClick={update}>Update</button></p> : null}
        {data.notice ? <p className="strip" role="status"><span>{data.notice}</span><button type="button" onClick={() => setState({ notice: null })}>OK</button></p> : null}
        {route.screen === "home" ? <Home {...props} />
          : route.screen === "classes" ? <Classes {...props} />
            : route.screen === "events" ? (route.id ? <EventDetail key={route.id} {...props} id={route.id} /> : <Events {...props} />)
              : route.screen === "fees" ? <Fees {...props} />
                : route.screen === "attendance" ? <Attendance {...props} />
                  : route.screen === "notices" ? <Notices {...props} />
                    : <Profile {...props} theme={theme} />}
      </main>
      <SideMenu open={menuOpen || previewMenu} data={data} items={menu} screen={route.screen} theme={theme}
        onClose={() => { setMenuOpen(false); if (previewMenu) location.hash = hrefFor("home"); }} />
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
