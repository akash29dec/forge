import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Bell, Check, ChevronRight, Copy, LogOut, MapPin, MessagesSquare, Video, X } from "lucide-react";
import type { AppContent, AppPersonal, SectionType, ThemeChoice } from "@/lib/student-app/config";
import { Animation, Empty, EmptyScreen, Picture, Section, SPEED } from "./components";
import { AttendanceCalendar, Banners, BatchCard, Batches, Cards, ClassList, ClassRow, CurrentPlans, EventList, FeeSummary, isLive, Links, NoticeList, owed, PlanCard, Shortcuts } from "./blocks";
import { ICONS } from "./icons";
import { ago, dayKey, dayName, longDate, money, plainDate, time } from "./lib/dates";
import type { FeedItem } from "./lib/feed";
import { hrefFor } from "./lib/route";
import { TodayPlans, todayPlans, VideoGrid } from "./plans";
import { ShoutCard } from "./shoutouts";
import { Bookings, upcoming } from "./slots";
import { askForDeletion, markNoticesSeen, reply, replyFor, signOut, type AppData } from "./lib/store";
import { saveStill, savedStill } from "./lib/theme";
import { ThemePicker } from "./menu";

export interface ScreenProps { data: AppData; me: AppPersonal; content: AppContent; now: number }

export function Home({ data, me, content, now }: ScreenProps) {
  const { settings, banners, events, announcements } = content;
  const zone = me.branch.timeZone;
  const today = dayKey(now, zone);
  const shouts = content.items.filter((item) => item.kind === "shoutout");
  const videos = content.items.filter((item) => item.kind === "video");
  const more = (href: string, label: string) => <a className="more" href={href}>{label}</a>;
  // A null block has nothing to show, so its heading is left out too.
  const blocks: Record<SectionType, () => { body: ReactNode; action?: ReactNode } | null> = {
    banners: () => banners.some((b) => isLive(b, now)) ? { body: <Banners banners={banners} motion={settings.motion} now={now} /> } : null,
    shortcuts: () => ({ body: <Shortcuts menu={settings.menu} /> }),
    cards: () => settings.cards.some((c) => c.visible) ? { body: <Cards settings={settings} me={me} events={events} now={now} /> } : null,
    plan: () => ({ body: <CurrentPlans me={me} today={today} />, action: more(hrefFor("fees"), "All fees") }),
    next_classes: () => ({ body: <ClassList me={me} now={now} limit={3} />, action: more(hrefFor("classes"), "All classes") }),
    bookings: () => upcoming(me.bookings, now).length ? { body: <Bookings bookings={me.bookings} zone={zone} now={now} />, action: more(hrefFor("slots"), "Book more") } : null,
    shoutouts: () => shouts[0] ? { body: <a href={hrefFor("shoutouts")}><ShoutCard item={shouts[0]} zone={zone} /></a>, action: shouts.length > 1 ? more(hrefFor("shoutouts"), "See all") : undefined } : null,
    today: () => todayPlans(content, today).length ? { body: <TodayPlans content={content} today={today} /> } : null,
    videos: () => videos.length ? { body: <VideoGrid items={videos.slice(0, 2)} />, action: more(hrefFor("videos"), "All videos") } : null,
    events: () => events.some((e) => Date.parse(e.endsAt) > now)
      ? { body: <EventList events={events} me={me} now={now} replies={(id) => replyFor(id, data)} limit={3} />, action: more(hrefFor("events"), "All events") } : null,
    fees: () => ({ body: <FeeSummary me={me} today={today} /> }),
    announcements: () => announcements.length ? { body: <NoticeList items={announcements} zone={zone} limit={2} />, action: more(hrefFor("notices"), "All") } : null,
    attendance: () => ({ body: <AttendanceCalendar days={me.attendance} today={today} /> }),
    batches: () => ({ body: <Batches me={me} today={today} /> }),
    links: () => settings.links.length ? { body: <Links links={settings.links} /> } : null,
  };
  return (
    <>
      <div className="greeting"><h1>Hi, {me.student.firstName}</h1><p>{longDate(now, zone)}</p></div>
      {settings.sections.filter((s) => s.visible).map((s, index) => {
        const block = blocks[s.type]();
        return block ? <Section key={s.type} title={s.title} action={block.action} motion={settings.motion} index={index}>{block.body}</Section> : null;
      })}
    </>
  );
}

export function Classes({ me, now }: ScreenProps) {
  return <ClassList me={me} now={now} />;
}

/** Everything about the student's batches in one place. */
export function Batch({ me, content, now }: ScreenProps) {
  const zone = me.branch.timeZone;
  if (!me.batches.length) return <Batches me={me} today="" />;
  const has = (screen: string) => content.settings.menu.some((m) => m.visible && m.target === `screen:${screen}`);
  return me.batches.map((batch) => {
    const classes = me.classes.filter((c) => c.batchId === batch.id && Date.parse(c.endsAt) > now).slice(0, 4);
    return (
      <section key={batch.id} className="section stack">
        <BatchCard batch={batch} today={dayKey(now, zone)} />
        {has("chat") || has("videos") ? <div className="links">
          {has("chat") ? <a href={hrefFor("chat", batch.id)}><MessagesSquare size={20} aria-hidden="true" />Batch chat</a> : null}
          {has("videos") ? <a href={hrefFor("videos")}><Video size={20} aria-hidden="true" />Videos</a> : null}
        </div> : null}
        {classes.length ? <div className="card"><h3 className="day">Next classes</h3><ul>{classes.map((c) => <ClassRow key={c.id} item={c} zone={zone} day={dayName(c.startsAt, zone, now)} />)}</ul></div> : null}
      </section>
    );
  });
}

export function Events({ data, me, content, now }: ScreenProps) {
  return <EventList events={content.events} me={me} now={now} replies={(id) => replyFor(id, data)} />;
}

export function EventDetail({ data, me, content, now, id }: ScreenProps & { id: string }) {
  const [celebrating, setCelebrating] = useState(false);
  const event = content.events.find((e) => e.id === id);
  if (!event) return <Empty>This event is no longer listed.</Empty>;
  const zone = me.branch.timeZone;
  const answer = replyFor(id, data);
  const waiting = data.pendingReplies[id] !== undefined && !data.syncing;
  const open = event.status === "published" && event.repliesOpen && Date.parse(event.endsAt) > now;
  const sameDay = dayKey(event.startsAt, zone) === dayKey(event.endsAt, zone);
  const { celebrate, speed } = content.settings.motion;
  const answerWith = (going: boolean) => {
    if (going && celebrate) setCelebrating(true);
    void reply(id, going);
  };
  return (
    <>
      <h2 className="page-title">{event.title}</h2>
      <div className={`banner event-hero bg-${event.background}${event.imageRef ? " with-picture" : ""}`}>
        {event.imageRef ? <Picture source={event.imageRef} className="banner-picture" /> : null}
        {event.animationRef ? <Animation name={event.animationRef} speed={SPEED[speed]} className="banner-animation" /> : null}
        <div className="banner-text"><h3>{dayName(event.startsAt, zone, now)}</h3>
          <p>{time(event.startsAt, zone)} to {sameDay ? time(event.endsAt, zone) : `${dayName(event.endsAt, zone, now)}, ${time(event.endsAt, zone)}`}</p></div>
      </div>
      {event.status === "cancelled" ? <p className="alert bad" role="status">This event is cancelled.</p> : null}
      {event.venue ? <p className="venue"><MapPin size={18} aria-hidden="true" />{event.venue}</p> : null}
      {event.description ? <p className="prose">{event.description}</p> : null}
      {open ? (
        <div className="card answer">
          <p><b>Are you coming?</b></p>
          <div className="answer-buttons">
            <button type="button" className={answer === true ? "button on" : "button quiet"} aria-pressed={answer === true} onClick={() => answerWith(true)}><Check size={18} aria-hidden="true" />I&apos;m coming</button>
            <button type="button" className={answer === false ? "button on" : "button quiet"} aria-pressed={answer === false} onClick={() => answerWith(false)}><X size={18} aria-hidden="true" />Can&apos;t make it</button>
          </div>
          {waiting ? <small role="status">Saved on this phone. It will be sent when you&apos;re online.</small> : null}
        </div>
      ) : null}
      {celebrating && celebrate ? <Animation name={celebrate} loop={false} speed={SPEED[speed]} className="celebrate" onDone={() => setCelebrating(false)} /> : null}
    </>
  );
}

/** What is owed and, when the academy added its UPI ID, a button that opens the student's UPI app with the amount filled in. */
function PayPanel({ me, content, today }: { me: AppPersonal; content: AppContent; today: string }) {
  const { upiId, payee, note } = content.settings.extras.pay;
  const [copied, setCopied] = useState(false);
  const { due, nextDue, late } = owed(me, today);
  const copy = () => void navigator.clipboard?.writeText(upiId!).then(() => setCopied(true), () => undefined);
  const upi = upiId && me.branch.currency === "INR" ? `upi://pay?${new URLSearchParams({
    pa: upiId, pn: payee ?? me.branch.name, ...(due > 0 ? { am: (due / 100).toFixed(2) } : {}), cu: "INR", tn: `Fees ${me.student.code}`,
  }).toString().replaceAll("+", "%20")}` : null;
  return (
    <div className="pay bg-brand">
      <div><span>{due === 0 ? "Fees" : late ? "Overdue" : "To pay"}</span><b className="amount">{due > 0 ? money(due, me.branch.currency) : "All paid"}</b>
        {due > 0 && nextDue ? <span>{late ? "Was due" : "Due"} {plainDate(nextDue)}</span> : null}</div>
      {due > 0 && upi ? <a className="button" href={upi}>Pay with a UPI app</a> : null}
      {due > 0 && upiId ? <button type="button" className="chip" onClick={copy}><Copy size={16} aria-hidden="true" />{copied ? "Copied" : upiId}</button> : null}
      {note ? <p>{note}</p> : due > 0 ? <p>{upi ? "The front desk marks it as paid once the money arrives." : "Pay at the front desk."}</p> : null}
    </div>
  );
}

export function Fees({ me, content, now }: ScreenProps) {
  const today = dayKey(now, me.branch.timeZone);
  return (
    <>
      <PayPanel me={me} content={content} today={today} />
      <div className="section stack">
        {me.enrolments.length ? me.enrolments.map((e) => <PlanCard key={e.id} item={e} today={today} />) : <Empty>No fee plan yet. The front desk can enrol you.</Empty>}
      </div>
      <div className="section">
        <div className="section-head"><h2>Invoices</h2></div>
        {me.invoices.length ? <ul className="card">{me.invoices.map((i) => (
          <li key={i.id} className="row"><span className="row-main"><b>{money(i.totalMinor, i.currency)}</b><small>{i.number}, {plainDate(i.issueDate)}</small></span>
            {i.dueMinor > 0 ? <span className={`tag${i.dueDate && i.dueDate < today ? " bad" : ""}`}>{money(i.dueMinor, i.currency)} due</span> : <span className="tag good">Paid</span>}</li>
        ))}</ul> : <Empty>No invoices yet.</Empty>}
      </div>
    </>
  );
}

export function Attendance({ me, now }: ScreenProps) {
  return <AttendanceCalendar days={me.attendance} today={dayKey(now, me.branch.timeZone)} browse />;
}

/** Everything under the bell. Lines that arrived since the last visit stay marked until the student leaves. */
export function Notices({ me, now, feed, seen }: ScreenProps & { feed: FeedItem[]; seen: number }) {
  const [before] = useState(seen);
  const newest = feed[0]?.at ?? 0;
  useEffect(() => markNoticesSeen(newest), [newest]);
  if (!feed.length) return <EmptyScreen icon={Bell} title="You're all caught up">Announcements, fee reminders and answers from the academy will be here.</EmptyScreen>;
  const zone = me.branch.timeZone;
  const today = dayKey(now, zone);
  const groups = [
    { name: "Today", items: feed.filter((item) => dayKey(item.at, zone) === today) },
    { name: "Earlier", items: feed.filter((item) => dayKey(item.at, zone) !== today) },
  ];
  return groups.filter((g) => g.items.length).map((g) => (
    <section key={g.name} className="section feed">
      <div className="section-head"><h2>{g.name}</h2></div>
      <ul className="card">{g.items.map((item) => {
        const Icon = ICONS[item.icon];
        const isNew = item.at > before;
        const line = <>
          <span className="round-icon"><Icon size={21} aria-hidden="true" /></span>
          <span className="row-main"><b>{item.title}{isNew ? <span className="sr"> (new)</span> : null}</b>{item.body ? <p>{item.body}</p> : null}<small>{ago(item.at, now)}</small></span>
        </>;
        return <li key={item.key} className={isNew ? "new" : undefined}>{item.href
          ? <a className="row" href={item.href} {...(item.outside ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{line}<ChevronRight size={18} aria-hidden="true" style={{ alignSelf: "center" }} /></a>
          : <div className="row">{line}</div>}</li>;
      })}</ul>
    </section>
  ));
}

export function Profile({ data, me, theme }: ScreenProps & { theme: ThemeChoice }) {
  const [still, setStill] = useState(savedStill);
  const [deleting, setDeleting] = useState(false);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const { student } = me;
  const pending = Object.keys(data.pendingReplies).length > 0;

  const requestDeletion = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await askForDeletion(reason.trim());
      setDeleting(false);
      setReason("");
      setMessage("Request sent. The academy will contact you before deleting anything.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not send the request.");
    }
  };

  return (
    <>
      <div className="card id-card">
        <b className="amount">{student.firstName} {student.lastName}</b>
        <span>Student ID {student.code}</span>
        <small>{[student.phone, student.email].filter(Boolean).join(", ") || "No contact details saved"}</small>
      </div>
      <div className="section">
        <div className="section-head"><h2>App</h2></div>
        <div className="card settings">
          <div>Colours<ThemePicker value={theme} /></div>
          <label>Reduce motion
            <input type="checkbox" role="switch" checked={still} onChange={(e) => { setStill(e.target.checked); saveStill(e.target.checked); }} />
          </label>
          <p><span>Last updated</span><span>{data.syncedAt ? ago(data.syncedAt) : "Never"}</span></p>
          <p><span>App version</span><span>{new Date(__BUILT_AT__).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}</span></p>
        </div>
      </div>
      {message ? <p className="alert" role="status">{message}</p> : null}
      <div className="section stack">
        {leaving ? (
          <div className="card stack" role="alertdialog" aria-label="Sign out">
            <p>Signing out removes your saved information from this phone.{pending ? " Your unsent event reply will be lost." : ""}</p>
            <div className="answer-buttons">
              <button type="button" className="button" onClick={() => void signOut()}>Sign out</button>
              <button type="button" className="button quiet" onClick={() => setLeaving(false)}>Stay signed in</button>
            </div>
          </div>
        ) : <button type="button" className="button quiet" onClick={() => setLeaving(true)}><LogOut size={18} aria-hidden="true" />Sign out</button>}
        {deleting ? (
          <form className="card stack" onSubmit={requestDeletion}>
            <label className="field">Why do you want your account deleted?
              <textarea required maxLength={500} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <div className="answer-buttons">
              <button className="button danger">Send request</button>
              <button type="button" className="button quiet" onClick={() => setDeleting(false)}>Keep my account</button>
            </div>
          </form>
        ) : <button type="button" className="text-button" onClick={() => { setDeleting(true); setMessage(null); }}>Delete my account</button>}
      </div>
    </>
  );
}
