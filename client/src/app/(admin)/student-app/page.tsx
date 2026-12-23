"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ExternalLink, Eye, EyeOff, Moon, Pencil, Plus, Sun, Trash2, Users } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { StatusBadge, type ForgeStatusTone } from "@/components/ui/status-badge";
import { BannerEditor, bannerInput, emptyBanner, emptyEvent, EventEditor, eventInput } from "@/components/student-app/content-editors";
import type { FieldContext } from "@/components/student-app/fields";
import { HomeDesigner, LinksDesigner, MotionDesigner, moved, MoveButtons } from "@/components/student-app/home-designer";
import { CardsDesigner, LookDesigner, MenuDesigner } from "@/components/student-app/menu-designer";
import { PhonePreview } from "@/components/student-app/phone-preview";
import { useDemoStore } from "@/demo/demo-store";
import { useSession } from "@/lib/auth/session-context";
import { useBrand } from "@/lib/brand/brand-context";
import { useDanceApi, type BatchSummary, type DanceStyle } from "@/lib/dance/dance-api";
import { isLinkUrl, type AppContent, type AppSettings } from "@/lib/student-app/config";
import { useStudentAppApi, type AdminBanner, type AdminContent, type AdminEvent, type BannerInput, type EventInput, type EventReply } from "@/lib/student-app/admin-api";

const TABS = [
  { key: "home", label: "Home screen" },
  { key: "menu", label: "Side menu" },
  { key: "look", label: "Look" },
  { key: "banners", label: "Banners" },
  { key: "events", label: "Events" },
] as const;
type Tab = (typeof TABS)[number]["key"];
/** Only the parts an admin edits, so the version number never counts as a change. */
const designOnly = ({ sections, cards, menu, look, motion, links }: AppSettings): AppSettings => ({ sections, cards, menu, look, motion, links });
type Draft<T, Row> = { input: T; existing: Row | null };
type Removal = { kind: "banner"; item: AdminBanner } | { kind: "event"; item: AdminEvent };

function bannerState(b: AdminBanner, now: number): { tone: ForgeStatusTone; label: string } {
  if (b.status === "draft") return { tone: "neutral", label: "Draft" };
  if (b.endsAt && Date.parse(b.endsAt) <= now) return { tone: "neutral", label: "Ended" };
  return Date.parse(b.startsAt) > now ? { tone: "scheduled", label: "Scheduled" } : { tone: "active", label: "Showing" };
}
function eventState(e: AdminEvent, now: number): { tone: ForgeStatusTone; label: string } {
  if (e.status === "cancelled") return { tone: "danger", label: "Cancelled" };
  if (e.status === "draft") return { tone: "neutral", label: "Draft" };
  return Date.parse(e.endsAt) <= now ? { tone: "neutral", label: "Over" } : { tone: "active", label: "Published" };
}

export default function StudentAppPage() {
  const api = useStudentAppApi();
  const dance = useDanceApi();
  const { user, authenticated, branchTimeZone } = useSession();
  const { state: demoState } = useDemoStore();
  const { brand } = useBrand();
  const role = dance.demo ? demoState.activeRole : user?.role ?? null;
  const allowed = role === "owner" || role === "manager";
  const zone = (dance.demo ? demoState.branch.timeZone : branchTimeZone) || "Asia/Kolkata";

  const [tab, setTab] = useState<Tab>("home");
  const [saved, setSaved] = useState<AdminContent | null>(null);
  const [design, setDesign] = useState<AppSettings | null>(null);
  const [bannerDraft, setBannerDraft] = useState<Draft<BannerInput, AdminBanner> | null>(null);
  const [eventDraft, setEventDraft] = useState<Draft<EventInput, AdminEvent> | null>(null);
  const [replies, setReplies] = useState<{ event: AdminEvent; items: EventReply[] } | null>(null);
  const [removal, setRemoval] = useState<Removal | null>(null);
  const [batches, setBatches] = useState<BatchSummary[]>([]);
  const [styles, setStyles] = useState<DanceStyle[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [previewTheme, setPreviewTheme] = useState<"light" | "dark" | null>(null);
  const [now] = useState(() => Date.now());

  const reload = useCallback(async () => {
    const next = await api.load();
    setSaved(next);
    return next;
  }, [api]);

  useEffect(() => {
    if (!allowed || (!dance.demo && !authenticated)) return;
    let active = true;
    void Promise.all([api.load(), dance.listBatches().catch(() => []), dance.listStyles().catch(() => [])]).then(
      ([content, batchList, styleList]) => {
        if (!active) return;
        setSaved(content);
        setDesign(content.settings);
        setBatches(batchList.filter((b) => b.status === "active"));
        setStyles(styleList.filter((s) => s.active));
      },
      (problem: unknown) => { if (active) setError(problem instanceof Error ? problem.message : "Could not load the student app."); },
    );
    return () => { active = false; };
  }, [allowed, api, authenticated, dance]);

  const run = async (task: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setNotice(await task());
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const dirty = Boolean(saved && design && JSON.stringify(designOnly(design)) !== JSON.stringify(designOnly(saved.settings)));

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // The preview shows what students would see once the open form is published.
  const preview = useMemo<AppContent | null>(() => {
    if (!saved || !design) return null;
    const events = saved.events.filter((e) => e.id !== eventDraft?.existing?.id && e.status !== "draft").map((e) => ({ ...e, status: e.status as "published" | "cancelled" }));
    if (eventDraft) events.push({ ...eventDraft.input, id: "draft", version: 0, goingCount: 0, title: eventDraft.input.title || "Event title", status: "published" });
    const banners = saved.banners.filter((b) => b.id !== bannerDraft?.existing?.id && b.status === "published");
    if (bannerDraft) banners.unshift({ ...bannerDraft.input, id: "draft", version: 0, title: bannerDraft.input.title || "Banner title", startsAt: new Date(0).toISOString(), endsAt: null });
    return {
      settings: { ...designOnly(design), links: design.links.filter((l) => l.label && isLinkUrl(l.url)) },
      banners,
      events: events.filter((e) => Date.parse(e.endsAt) > now).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt)),
      announcements: [{ id: "sample", title: "Studio closed on Sunday", body: "Weekend batches move to Monday, same time.", publishAt: new Date(now).toISOString(), expiresAt: null }],
    };
  }, [bannerDraft, design, eventDraft, now, saved]);
  const appBrand = useMemo(() => ({ name: brand.name, shortName: brand.shortName, tagline: brand.tagline, logoDataUrl: brand.logoDataUrl, palette: brand.palette }), [brand]);

  const when = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: zone, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  const audienceLabel = (item: { audience: string; audienceId: string | null }) =>
    item.audience === "batch" ? batches.find((b) => b.id === item.audienceId)?.name ?? "One batch"
      : item.audience === "style" ? styles.find((s) => s.id === item.audienceId)?.name ?? "One style" : "All students";

  if (!allowed) {
    return (
      <div className="space-y-6">
        <PageHeader title="Student app" />
        <Card><p className="text-sm text-[var(--color-text-secondary)]">Only a Super admin or Branch admin can change the student app.</p></Card>
      </div>
    );
  }

  const context: FieldContext = { zone, uploadsReady: saved?.uploadsReady ?? false, upload: api.upload, onError: setError, batches, styles };

  const saveDesign = () => run(async () => {
    const result = await api.saveSettings(designOnly(design!), saved!.settings.version);
    setSaved({ ...saved!, settings: result });
    setDesign(result);
    return "Saved. Students see it the next time their app updates.";
  });
  const saveBanner = (input: BannerInput) => run(async () => {
    await api.saveBanner(input, bannerDraft?.existing ?? undefined);
    setBannerDraft(null);
    await reload();
    return input.status === "published" ? "Banner published." : "Banner saved as a draft. Students cannot see it.";
  });
  const saveEvent = (input: EventInput) => run(async () => {
    await api.saveEvent(input, eventDraft?.existing ?? undefined);
    setEventDraft(null);
    await reload();
    return input.status === "published" ? "Event published." : "Event saved as a draft. Students cannot see it.";
  });
  const moveBanner = (from: number, to: number) => run(async () => {
    const order = moved(saved!.banners, from, to);
    for (const [index, banner] of order.entries()) {
      if (banner.sortOrder !== index) await api.saveBanner({ sortOrder: index }, banner);
    }
    await reload();
    return "Order saved.";
  });
  const remove = () => run(async () => {
    if (removal!.kind === "banner") await api.deleteBanner(removal!.item.id);
    else await api.deleteEvent(removal!.item.id);
    const name = removal!.item.title;
    setRemoval(null);
    await reload();
    return `“${name}” deleted.`;
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Student app"
        subtitle="What students see on their phones"
        actions={<Button asChild variant="secondary"><a href="/app/" target="_blank" rel="noopener noreferrer"><ExternalLink className="size-4" aria-hidden="true" />Open the app</a></Button>}
      />
      {error ? <p role="alert" className="rounded-lg bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]">{notice}</p> : null}

      {!saved || !design || !preview ? (error ? null : <Card><p className="text-sm text-[var(--color-text-secondary)]">Loading the student app…</p></Card>) : (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 space-y-6">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Part of the app">
              {TABS.map((t) => (
                <Button key={t.key} type="button" allowOffline variant={tab === t.key ? "primary" : "secondary"} aria-pressed={tab === t.key} onClick={() => setTab(t.key)}>{t.label}</Button>
              ))}
            </div>

            {tab === "home" || tab === "menu" || tab === "look" ? (
              <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); void saveDesign(); }}>
                {tab === "home" ? <>
                <HomeDesigner value={design} onChange={setDesign} />
                <CardsDesigner value={design.cards} onChange={(cards) => setDesign({ ...design, cards })} />
                <LinksDesigner value={design.links} onChange={(links) => setDesign({
                  ...design, links,
                  // The first link also switches its section on; otherwise nobody would see it.
                  sections: design.links.length === 0 && links.length ? design.sections.map((s) => (s.type === "links" ? { ...s, visible: true } : s)) : design.sections,
                })} />
                </> : tab === "menu" ? <MenuDesigner value={design.menu} onChange={(menu) => setDesign({ ...design, menu })} /> : <>
                <LookDesigner value={design.look} onChange={(look) => { setPreviewTheme(null); setDesign({ ...design, look }); }} />
                <MotionDesigner value={design.motion} onChange={(motion) => setDesign({ ...design, motion })} context={context} />
                </>}
                <div className="glass-popover sticky bottom-24 z-10 lg:bottom-3 flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--color-border)] p-3">
                  <Button type="submit" loading={busy} disabled={!dirty}>Save design</Button>
                  <Button type="button" variant="ghost" disabled={!dirty || busy} onClick={() => setDesign(saved.settings)}>Undo changes</Button>
                  <span className="text-xs text-[var(--color-text-secondary)]">{dirty ? "You have unsaved changes." : "Everything is saved."}</span>
                </div>
              </form>
            ) : null}

            {tab === "banners" ? (
              <>
                {bannerDraft ? (
                  <BannerEditor key={bannerDraft.existing?.id ?? "new"} value={bannerDraft.input} editing={Boolean(bannerDraft.existing)} busy={busy} context={context} events={saved.events.filter((e) => e.status === "published")}
                    onChange={(input) => setBannerDraft({ ...bannerDraft, input })} onSave={(input) => void saveBanner(input)} onCancel={() => setBannerDraft(null)} />
                ) : <Button type="button" onClick={() => setBannerDraft({ input: emptyBanner(saved.banners.length), existing: null })}><Plus className="size-4" aria-hidden="true" />New banner</Button>}
                {saved.banners.length ? (
                  <Card>
                    <ul className="divide-y divide-[var(--color-border)]">
                      {saved.banners.map((banner, index) => {
                        const state = bannerState(banner, now);
                        return (
                          <li key={banner.id} className="flex flex-wrap items-center gap-3 py-3">
                            <div className="min-w-40 flex-1">
                              <p className="text-sm font-semibold break-words">{banner.title}</p>
                              <p className="text-xs text-[var(--color-text-secondary)]">{audienceLabel(banner)} · from {when(banner.startsAt)}{banner.endsAt ? ` until ${when(banner.endsAt)}` : ""}</p>
                            </div>
                            <StatusBadge tone={state.tone} label={state.label} />
                            <div className="flex flex-wrap items-center gap-1">
                              <MoveButtons name={banner.title} index={index} count={saved.banners.length} onMove={(to) => void moveBanner(index, to)} />
                              <Button type="button" size="sm" variant="secondary" disabled={busy} aria-label={`${banner.status === "published" ? "Hide" : "Show"} ${banner.title}`} onClick={() => void run(async () => {
                                const status = banner.status === "published" ? "draft" : "published";
                                await api.saveBanner({ status }, banner);
                                await reload();
                                return status === "published" ? "Banner is on." : "Banner is off. Students stop seeing it when their app updates.";
                              })}>{banner.status === "published" ? <><EyeOff className="size-3.5" aria-hidden="true" />Hide</> : <><Eye className="size-3.5" aria-hidden="true" />Show</>}</Button>
                              <Button type="button" size="sm" variant="secondary" onClick={() => setBannerDraft({ input: bannerInput(banner), existing: banner })}><Pencil className="size-3.5" aria-hidden="true" />Edit</Button>
                              <Button type="button" size="sm" variant="ghost" aria-label={`Delete ${banner.title}`} onClick={() => setRemoval({ kind: "banner", item: banner })}><Trash2 className="size-4" aria-hidden="true" /></Button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </Card>
                ) : <Card><p className="text-sm text-[var(--color-text-secondary)]">No banners yet. Add one to greet students on the home screen.</p></Card>}
              </>
            ) : null}

            {tab === "events" ? (
              <>
                {eventDraft ? (
                  <EventEditor key={eventDraft.existing?.id ?? "new"} value={eventDraft.input} editing={Boolean(eventDraft.existing)} busy={busy} context={context}
                    onChange={(input) => setEventDraft({ ...eventDraft, input })} onSave={(input) => void saveEvent(input)} onCancel={() => setEventDraft(null)} />
                ) : <Button type="button" onClick={() => setEventDraft({ input: emptyEvent(zone), existing: null })}><Plus className="size-4" aria-hidden="true" />New event</Button>}
                {saved.events.length ? (
                  <Card>
                    <ul className="divide-y divide-[var(--color-border)]">
                      {saved.events.map((event) => {
                        const state = eventState(event, now);
                        return (
                          <li key={event.id} className="flex flex-wrap items-center gap-3 py-3">
                            <div className="min-w-40 flex-1">
                              <p className="text-sm font-semibold break-words">{event.title}</p>
                              <p className="text-xs text-[var(--color-text-secondary)]">{when(event.startsAt)} · {audienceLabel(event)}{event.venue ? ` · ${event.venue}` : ""}</p>
                            </div>
                            <StatusBadge tone={state.tone} label={state.label} />
                            <div className="flex flex-wrap items-center gap-1">
                              <Button type="button" size="sm" variant="secondary" onClick={() => void run(async () => { setReplies({ event, items: await api.replies(event.id) }); return null; })}><Users className="size-3.5" aria-hidden="true" />{event.goingCount} coming</Button>
                              <Button type="button" size="sm" variant="secondary" onClick={() => setEventDraft({ input: eventInput(event), existing: event })}><Pencil className="size-3.5" aria-hidden="true" />Edit</Button>
                              {event.status === "published" && Date.parse(event.endsAt) > now ? (
                                <Button type="button" size="sm" variant="ghost" onClick={() => void run(async () => { await api.saveEvent({ status: "cancelled" }, event); await reload(); return "Event cancelled. Students see it marked as cancelled."; })}>Cancel event</Button>
                              ) : null}
                              <Button type="button" size="sm" variant="ghost" aria-label={`Delete ${event.title}`} onClick={() => setRemoval({ kind: "event", item: event })}><Trash2 className="size-4" aria-hidden="true" /></Button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </Card>
                ) : <Card><p className="text-sm text-[var(--color-text-secondary)]">No events yet. Add a workshop, recital or show.</p></Card>}
                {replies ? (
                  <Card className="space-y-3">
                    <div className="flex items-center justify-between gap-3"><CardTitle>Replies: {replies.event.title}</CardTitle><Button type="button" size="sm" variant="ghost" onClick={() => setReplies(null)}>Close</Button></div>
                    {replies.items.length ? <ul className="divide-y divide-[var(--color-border)] text-sm">{replies.items.map((r) => (
                      <li key={r.memberId} className="flex items-center justify-between gap-3 py-2"><span>{r.firstName} {r.lastName} <span className="text-xs text-[var(--color-text-secondary)]">{r.memberCode}</span></span><StatusBadge tone={r.going ? "active" : "neutral"} label={r.going ? "Coming" : "Not coming"} /></li>
                    ))}</ul> : <p className="text-sm text-[var(--color-text-secondary)]">No replies yet.</p>}
                  </Card>
                ) : null}
              </>
            ) : null}
          </div>
          <aside className="lg:sticky lg:top-20" aria-label="Preview">
            <PhonePreview brand={appBrand} content={preview} theme={previewTheme} screen={tab === "events" ? (eventDraft ? "events/draft" : "events") : tab === "menu" ? "menu" : "home"} />
            <div className="mt-3 flex justify-center gap-2" role="group" aria-label="Preview colours">
              {(["light", "dark"] as const).map((mode) => (
                <Button key={mode} type="button" size="sm" allowOffline variant={previewTheme === mode ? "primary" : "secondary"} aria-pressed={previewTheme === mode} onClick={() => setPreviewTheme(previewTheme === mode ? null : mode)}>
                  {mode === "light" ? <Sun className="size-3.5" aria-hidden="true" /> : <Moon className="size-3.5" aria-hidden="true" />}{mode === "light" ? "Light" : "Dark"}
                </Button>
              ))}
            </div>
            <p className="mt-2 text-center text-xs text-[var(--color-text-secondary)]">Live preview with a sample student</p>
          </aside>
        </div>
      )}

      <ConfirmDialog
        open={removal !== null}
        onOpenChange={(open) => { if (!open) setRemoval(null); }}
        title={removal?.kind === "event" ? "Delete event" : "Delete banner"}
        description={removal ? `Delete “${removal.item.title}”?` : ""}
        consequence={removal?.kind === "event" ? "It disappears from the app and its replies are deleted. To tell students it is off, cancel it instead." : "It disappears from the app the next time each phone updates."}
        confirmLabel="Delete"
        onConfirm={remove}
      />
    </div>
  );
}
