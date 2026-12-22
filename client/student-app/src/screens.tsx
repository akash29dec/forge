import { useState, type FormEvent, type ReactNode } from "react";
import { ArrowLeft, Check, LogOut, MapPin, X } from "lucide-react";
import type { AppContent, AppPersonal, SectionType } from "@/lib/student-app/config";
import { formatMoneyMinor } from "@/lib/format";
import { Animation, Empty, Picture, Section, SPEED } from "./components";
import { Banners, Batches, ClassList, EventList, FeeSummary, isLive, Links, Notices, Practice } from "./blocks";
import { ago, dayKey, dayName, plainDate, time } from "./lib/dates";
import { hrefFor } from "./lib/route";
import { askForDeletion, reply, replyFor, signOut, type AppData } from "./lib/store";
import { saveStill, savedStill, savedTheme, saveTheme, type ThemeChoice } from "./lib/theme";

export interface ScreenProps { data: AppData; me: AppPersonal; content: AppContent; now: number }

export function Home({ data, me, content, now }: ScreenProps) {
  const { settings, banners, events, announcements } = content;
  const zone = me.branch.timeZone;
  const today = dayKey(now, zone);
  const more = (href: string, label: string) => <a className="more" href={href}>{label}</a>;
  // A null block has nothing to show, so its heading is left out too.
  const blocks: Record<SectionType, () => { body: ReactNode; action?: ReactNode } | null> = {
    banners: () => banners.some((b) => isLive(b, now)) ? { body: <Banners banners={banners} motion={settings.motion} now={now} /> } : null,
    next_classes: () => ({ body: <ClassList me={me} now={now} limit={3} />, action: more(hrefFor("classes"), "All classes") }),
    events: () => events.some((e) => Date.parse(e.endsAt) > now)
      ? { body: <EventList events={events} me={me} now={now} replies={(id) => replyFor(id, data)} limit={3} />, action: more(hrefFor("events"), "All events") } : null,
    fees: () => ({ body: <FeeSummary me={me} today={today} /> }),
    announcements: () => announcements.length ? { body: <Notices items={announcements} zone={zone} limit={2} />, action: more(hrefFor("events"), "All") } : null,
    attendance: () => ({ body: <Practice days={me.attendance} today={today} /> }),
    batches: () => ({ body: <Batches me={me} /> }),
    links: () => settings.links.length ? { body: <Links links={settings.links} /> } : null,
  };
  return (
    <>
      <header className="hello">
        <p>{me.branch.name}</p>
        <h1>Hi {me.student.firstName}</h1>
      </header>
      {settings.sections.filter((s) => s.visible).map((s, index) => {
        const block = blocks[s.type]();
        return block ? <Section key={s.type} title={s.title} action={block.action} motion={settings.motion} index={index}>{block.body}</Section> : null;
      })}
    </>
  );
}

function Title({ children, back }: { children: ReactNode; back?: string }) {
  return (
    <header className="title">
      {back ? <a href={back} className="icon-button" aria-label="Back"><ArrowLeft size={20} aria-hidden="true" /></a> : null}
      <h1>{children}</h1>
    </header>
  );
}

export function Classes({ me, now }: ScreenProps) {
  return (
    <>
      <Title>Classes</Title>
      <div className="section"><ClassList me={me} now={now} /></div>
      <div className="section"><div className="section-head"><h2>My batches</h2></div><Batches me={me} /></div>
    </>
  );
}

export function Events({ data, me, content, now }: ScreenProps) {
  return (
    <>
      <Title>Events</Title>
      <div className="section"><EventList events={content.events} me={me} now={now} replies={(id) => replyFor(id, data)} /></div>
      <div className="section"><div className="section-head"><h2>Announcements</h2></div><Notices items={content.announcements} zone={me.branch.timeZone} /></div>
    </>
  );
}

export function EventDetail({ data, me, content, now, id }: ScreenProps & { id: string }) {
  const [celebrating, setCelebrating] = useState(false);
  const event = content.events.find((e) => e.id === id);
  if (!event) return <><Title back={hrefFor("events")}>Event</Title><Empty>This event is no longer listed.</Empty></>;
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
      <Title back={hrefFor("events")}>{event.title}</Title>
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

export function Fees({ me, now }: ScreenProps) {
  const today = dayKey(now, me.branch.timeZone);
  return (
    <>
      <Title>Fees</Title>
      <div className="section"><FeeSummary me={me} today={today} /></div>
      <div className="section">
        <div className="section-head"><h2>Enrolments</h2></div>
        {me.enrolments.length ? <ul className="card">{me.enrolments.map((e) => (
          <li key={e.id} className="row"><span className="row-main"><b>{e.plan}</b><small>{plainDate(e.startDate)} to {plainDate(e.endDate)}</small></span>
            <span className={`tag${e.status === "active" ? " good" : ""}`}>{e.status[0]!.toUpperCase() + e.status.slice(1)}</span></li>
        ))}</ul> : <Empty>No fee plan yet. The front desk can enrol you.</Empty>}
      </div>
      <div className="section">
        <div className="section-head"><h2>Invoices</h2></div>
        {me.invoices.length ? <ul className="card">{me.invoices.map((i) => (
          <li key={i.id} className="row"><span className="row-main"><b>{formatMoneyMinor(i.totalMinor, i.currency)}</b><small>{i.number} · {plainDate(i.issueDate)}</small></span>
            {i.dueMinor > 0 ? <span className={`tag${i.dueDate && i.dueDate < today ? " bad" : ""}`}>{formatMoneyMinor(i.dueMinor, i.currency)} due</span> : <span className="tag good">Paid</span>}</li>
        ))}</ul> : <Empty>No invoices yet.</Empty>}
      </div>
    </>
  );
}

export function Profile({ data, me, onTheme }: ScreenProps & { onTheme: () => void }) {
  const [theme, setTheme] = useState<ThemeChoice>(savedTheme);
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
      <Title>Profile</Title>
      <div className="card id-card">
        <b className="amount">{student.firstName} {student.lastName}</b>
        <span>Student ID {student.code}</span>
        <small>{[student.phone, student.email].filter(Boolean).join(" · ") || "No contact details saved"}</small>
      </div>
      <div className="section">
        <div className="section-head"><h2>App</h2></div>
        <div className="card settings">
          <label>Colours
            <select value={theme} onChange={(e) => { const next = e.target.value as ThemeChoice; setTheme(next); saveTheme(next); onTheme(); }}>
              <option value="system">Same as phone</option><option value="light">Light</option><option value="dark">Dark</option>
            </select>
          </label>
          <label>Reduce motion
            <input type="checkbox" role="switch" checked={still} onChange={(e) => { setStill(e.target.checked); saveStill(e.target.checked); }} />
          </label>
          <p><span>Last updated</span><span>{data.syncedAt ? ago(data.syncedAt) : "Never"}</span></p>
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
