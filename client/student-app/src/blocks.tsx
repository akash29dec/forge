import { useEffect, useRef, useState } from "react";
import { ChevronRight, Globe, Link as LinkIcon, Mail, MapPin, MessageCircle, Phone, PlaySquare, Camera, Video } from "lucide-react";
import type { AppBanner, AppContent, AppEvent, AppLink, AppMotion, AppPersonal } from "@/lib/student-app/config";
import { formatMoneyMinor } from "@/lib/format";
import { Animation, DateTile, Empty, Picture, SPEED } from "./components";
import { clock, dayKey, dayName, dayNumber, fullDate, monthShort, plainDate, time } from "./lib/dates";
import { hrefFor, type Screen } from "./lib/route";
import { useStill } from "./lib/theme";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Banners and events arrive ahead of time, so they also start and end on time offline. */
export const isLive = (item: { startsAt: string; endsAt: string | null }, now: number) =>
  Date.parse(item.startsAt) <= now && (!item.endsAt || Date.parse(item.endsAt) > now);

export function targetHref(target: string): { href: string; outside: boolean } {
  if (target.startsWith("screen:")) return { href: hrefFor(target.slice(7) as Screen), outside: false };
  if (target.startsWith("event:")) return { href: hrefFor("events", target.slice(6)), outside: false };
  return { href: target, outside: true };
}

function BannerCard({ banner, motion }: { banner: AppBanner; motion: AppMotion }) {
  const link = banner.buttonTarget ? targetHref(banner.buttonTarget) : null;
  return (
    <article className={`banner bg-${banner.background}${banner.imageRef ? " with-picture" : ""}`}>
      {banner.imageRef ? <Picture source={banner.imageRef} className="banner-picture" /> : null}
      {banner.animationRef ? <Animation name={banner.animationRef} speed={SPEED[motion.speed]} className="banner-animation" /> : null}
      <div className="banner-text">
        <h3>{banner.title}</h3>
        {banner.body ? <p>{banner.body}</p> : null}
        {link && banner.buttonLabel ? (
          <a className="banner-button" href={link.href} {...(link.outside ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{banner.buttonLabel}</a>
        ) : null}
      </div>
    </article>
  );
}

export function Banners({ banners, motion, now }: { banners: AppBanner[]; motion: AppMotion; now: number }) {
  const still = useStill();
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const touched = useRef(false);
  const live = banners.filter((b) => isLive(b, now));
  const count = live.length;

  useEffect(() => {
    if (count < 2 || motion.bannerSeconds === 0 || still) return;
    const timer = setInterval(() => {
      const box = track.current;
      if (!box || touched.current || document.visibilityState !== "visible") return;
      const next = (Math.round(box.scrollLeft / box.clientWidth) + 1) % count;
      box.scrollTo({ left: next * box.clientWidth, behavior: "smooth" });
    }, motion.bannerSeconds * 1000);
    return () => clearInterval(timer);
  }, [count, motion.bannerSeconds, still]);

  if (!count) return null;
  return (
    <div className="banners" role="group" aria-label="Banners">
      <div
        ref={track}
        className="banner-track"
        tabIndex={count > 1 ? 0 : undefined}
        onPointerDown={() => { touched.current = true; }}
        onFocus={() => { touched.current = true; }}
        onScroll={(e) => setIndex(Math.round(e.currentTarget.scrollLeft / Math.max(1, e.currentTarget.clientWidth)))}
      >
        {live.map((b) => <BannerCard key={b.id} banner={b} motion={motion} />)}
      </div>
      {count > 1 ? <div className="dots" aria-hidden="true">{live.map((b, i) => <i key={b.id} className={i === index ? "on" : ""} />)}</div> : null}
    </div>
  );
}

export function ClassRow({ item, zone }: { item: AppPersonal["classes"][number]; zone: string }) {
  const cancelled = item.status === "cancelled";
  return (
    <li className={`row${cancelled ? " off" : ""}`}>
      <span className="row-time"><b>{time(item.startsAt, zone)}</b>{time(item.endsAt, zone)}</span>
      <span className="row-main">
        <b>{item.name}</b>
        <small>{[item.room, item.instructor].filter(Boolean).join(" · ") || (item.meetingUrl ? "Online" : "Studio")}</small>
      </span>
      {cancelled ? <span className="tag bad">Cancelled</span>
        : item.booking === "waitlisted" ? <span className="tag">Waitlist</span>
          : item.meetingUrl ? <a className="chip" href={item.meetingUrl} target="_blank" rel="noopener noreferrer"><Video size={15} aria-hidden="true" />Join</a> : null}
    </li>
  );
}

export function ClassList({ me, now, limit }: { me: AppPersonal; now: number; limit?: number }) {
  const zone = me.branch.timeZone;
  const items = me.classes.filter((c) => Date.parse(c.endsAt) > now).slice(0, limit);
  if (!items.length) return <Empty>No classes in the next two weeks. New ones show up here as soon as they are scheduled.</Empty>;
  const days = new Map<string, AppPersonal["classes"]>();
  for (const item of items) days.set(dayKey(item.startsAt, zone), [...(days.get(dayKey(item.startsAt, zone)) ?? []), item]);
  return (
    <div className="day-list">
      {[...days.entries()].map(([key, list]) => (
        <div key={key} className="card">
          <h3 className="day">{dayName(list[0]!.startsAt, zone, now)}</h3>
          <ul>{list.map((c) => <ClassRow key={c.id} item={c} zone={zone} />)}</ul>
        </div>
      ))}
    </div>
  );
}

export function EventCard({ event, zone, going }: { event: AppEvent; zone: string; going: boolean | undefined }) {
  return (
    <a className="card event" href={hrefFor("events", event.id)}>
      <DateTile day={dayNumber(event.startsAt, zone)} month={monthShort(event.startsAt, zone)} />
      <span className="row-main">
        <b>{event.title}</b>
        <small>{[time(event.startsAt, zone), event.venue].filter(Boolean).join(" · ")}</small>
      </span>
      {event.status === "cancelled" ? <span className="tag bad">Cancelled</span>
        : going ? <span className="tag good">Going</span> : <ChevronRight size={18} aria-hidden="true" />}
    </a>
  );
}

export function EventList({ events, me, now, replies, limit }: {
  events: AppEvent[]; me: AppPersonal; now: number; replies: (id: string) => boolean | undefined; limit?: number;
}) {
  const items = events.filter((e) => Date.parse(e.endsAt) > now).slice(0, limit);
  if (!items.length) return <Empty>No events yet. Workshops and shows will be listed here.</Empty>;
  return <div className="stack">{items.map((e) => <EventCard key={e.id} event={e} zone={me.branch.timeZone} going={replies(e.id)} />)}</div>;
}

export function FeeSummary({ me, today }: { me: AppPersonal; today: string }) {
  const due = me.invoices.reduce((sum, i) => sum + Math.max(0, i.dueMinor), 0);
  const nextDue = me.invoices.filter((i) => i.dueMinor > 0 && i.dueDate).map((i) => i.dueDate!).sort()[0];
  const plan = me.enrolments.find((e) => e.status === "active") ?? me.enrolments[0];
  const late = Boolean(nextDue && nextDue < today);
  return (
    <a className={`card fee${late ? " late" : ""}`} href={hrefFor("fees")}>
      <span className="row-main">
        <small>{due > 0 ? (late ? "Overdue" : "To pay") : "Fees"}</small>
        <b className="amount">{due > 0 ? formatMoneyMinor(due, me.branch.currency) : "All paid"}</b>
        <small>
          {due > 0 && nextDue ? `${late ? "Was due" : "Due"} ${plainDate(nextDue)}`
            : plan ? `${plan.plan}, until ${plainDate(plan.endDate)}` : "No fee plan yet"}
        </small>
      </span>
      <ChevronRight size={18} aria-hidden="true" />
    </a>
  );
}

export function Notices({ items, zone, limit }: { items: AppContent["announcements"]; zone: string; limit?: number }) {
  if (!items.length) return <Empty>No announcements right now.</Empty>;
  return (
    <div className="stack">
      {items.slice(0, limit).map((a) => (
        <article key={a.id} className="card notice">
          <h3>{a.title}</h3>
          <p>{a.body}</p>
          <small>{fullDate(a.publishAt, zone)}</small>
        </article>
      ))}
    </div>
  );
}

/** This month in rows of eight, the way dancers count. Filled counts are days with a class. */
export function Practice({ days, today }: { days: string[]; today: string }) {
  const month = today.slice(0, 7);
  const total = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  const attended = new Set(days.filter((d) => d.startsWith(month)));
  return (
    <div className="card practice">
      <p><b className="amount">{attended.size}</b> {attended.size === 1 ? "class day" : "class days"} this month</p>
      <div className="counts" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => {
          const day = `${month}-${String(i + 1).padStart(2, "0")}`;
          return <i key={day} className={attended.has(day) ? "hit" : day === today ? "today" : day > today ? "ahead" : ""}>{i + 1}</i>;
        })}
      </div>
    </div>
  );
}

export function Batches({ me }: { me: AppPersonal }) {
  if (!me.batches.length) return <Empty>You are not in a batch yet. Ask the front desk to add you.</Empty>;
  return (
    <div className="stack">
      {me.batches.map((b) => (
        <article key={b.id} className="card batch" style={b.color ? { borderInlineStartColor: b.color } : undefined}>
          <h3>{b.name}</h3>
          <p>{b.weekdays.map((d) => WEEKDAYS[d - 1]).join(", ")} at {clock(b.startTime)}</p>
          <small>{[b.level ? `${b.style}, ${b.level}` : b.style, b.room, b.instructor].filter(Boolean).join(" · ")}</small>
        </article>
      ))}
    </div>
  );
}

const ICONS: Record<AppLink["icon"], typeof LinkIcon> = {
  link: Globe, whatsapp: MessageCircle, phone: Phone, instagram: Camera, youtube: PlaySquare, map: MapPin, mail: Mail,
};
export function Links({ links }: { links: AppLink[] }) {
  if (!links.length) return null;
  return (
    <div className="links">
      {links.map((l) => {
        const Icon = ICONS[l.icon];
        return <a key={`${l.label}${l.url}`} href={l.url} target="_blank" rel="noopener noreferrer"><Icon size={20} aria-hidden="true" />{l.label}</a>;
      })}
    </div>
  );
}
