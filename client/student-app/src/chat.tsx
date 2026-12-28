import { useState, type FormEvent } from "react";
import { ChevronRight, FileText, Image, MessagesSquare, Play, Send, Video } from "lucide-react";
import { CHAT_MEDIA, groupRules, type AppPersonal, type AppSettings, type ChatMedia } from "@/lib/student-app/config";
import { Attachment, type Sent } from "./attach";
import { Empty, EmptyScreen, initials } from "./components";
import { isPreview } from "./lib/mode";
import { hrefFor } from "./lib/route";
import type { ScreenProps } from "./screens";

/*
 * Group chat: the screens and the academy's sending rules. Messages are not
 * connected yet, so everyone sees the same marked example, and only the App
 * designer's preview lets you type.
 */

interface Message { from: string | null; text: string; at: string; media?: "pictures" | "videos"; sent?: Sent }
const SAMPLE: Message[] = [
  { from: "Meera Nair", text: "Lovely energy today! Please practise the last two counts slowly at home.", at: "6:42 pm" },
  { from: "Meera Nair", text: "Here is the full sequence.", at: "6:44 pm", media: "videos" },
  { from: "Kabir S.", text: "Thank you ma'am. Do we wear the red dupatta on Saturday?", at: "7:10 pm" },
  { from: "Meera Nair", text: "Yes, red. Reach by 5 pm.", at: "7:12 pm" },
];
const MEDIA_ICONS = { pictures: Image, videos: Video, files: FileText } as const;
const ACCEPT = { pictures: "image/*", videos: "video/*,.mkv" } as const;

interface Group { id: string; name: string; note: string }
function groupsFor(settings: AppSettings, me: AppPersonal, academy: string): Group[] {
  return [
    ...(settings.extras.chat.academyGroup ? [{ id: "academy", name: academy, note: "Everyone at the academy" }] : []),
    ...me.batches.map((b) => ({ id: b.id, name: b.name, note: b.instructor ? `Batch with ${b.instructor}` : "Your batch" })),
  ];
}

export function Chats({ data, me, content }: ScreenProps) {
  const groups = groupsFor(content.settings, me, data.brand?.name ?? "Academy");
  if (!groups.length) return <EmptyScreen icon={MessagesSquare} title="No groups yet">You join a group when the front desk adds you to a batch.</EmptyScreen>;
  return (
    <div className="card" style={{ paddingBlock: 4 }}>
      {groups.map((g) => (
        <a key={g.id} className="chat-row" href={hrefFor("chat", g.id)}>
          <span className="face" aria-hidden="true">{initials(g.name)}</span>
          <span className="row-main"><b>{g.name}</b><small>{g.note}</small></span>
          <ChevronRight size={18} aria-hidden="true" />
        </a>
      ))}
    </div>
  );
}

/** "Students can send messages and links here." */
export function rulesText(rules: Record<ChatMedia, boolean>): string {
  const allowed = CHAT_MEDIA.filter((m) => rules[m.key]).map((m) => m.label.toLowerCase());
  if (!allowed.length) return "Only the academy can send messages here.";
  const last = allowed.pop()!;
  return `Students can send ${allowed.length ? `${allowed.join(", ")} and ${last}` : last} here.`;
}

export function ChatThread({ data, me, content, id }: ScreenProps & { id: string }) {
  const [own, setOwn] = useState<Message[]>([]);
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const group = groupsFor(content.settings, me, data.brand?.name ?? "Academy").find((g) => g.id === id);
  if (!group) return <Empty>You are not in this group.</Empty>;
  const rules = groupRules(content.settings.extras.chat, id);
  const live = isPreview();
  const send = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setOwn([...own, { from: null, text: text.trim(), at: "now" }]);
    setText("");
  };
  return (
    <>
      <p className="chat-note"><b>Example messages.</b> {live ? rulesText(rules) : "Chat opens soon. The academy will tell you when."}</p>
      <div className="thread">
        {[...SAMPLE, ...own].map((m, i) => (
          <div key={i} className={`bubble${m.from ? "" : " own"}`}>
            {m.from ? <b>{m.from}</b> : null}
            {m.media ? <div className="thumb bg-ocean">{m.sent?.picture ? <img src={m.sent.picture} alt="" /> : null}{m.media === "videos" ? <span><Play size={20} aria-hidden="true" /></span> : null}</div> : null}
            {m.sent ? <small>{m.sent.size}</small> : null}
            {m.text}<time>{m.at}</time>
          </div>
        ))}
      </div>
      {/* Stays at the bottom of the screen: the chosen file above the message box. */}
      <div className="dock">
        {file ? (
          <Attachment key={`${file.name}.${file.size}.${file.lastModified}`} file={file} onCancel={() => setFile(null)}
            onSend={(sent) => { setOwn([...own, { from: null, text: "", at: "now", media: sent.kind === "video" ? "videos" : "pictures", sent }]); setFile(null); }} />
        ) : null}
        {rules.text || rules.links || rules.pictures || rules.videos ? (
          <form className="composer" onSubmit={send}>
            {(["pictures", "videos", "files"] as const).filter((key) => rules[key]).map((key) => {
              const Icon = MEDIA_ICONS[key];
              const label = `Send ${CHAT_MEDIA.find((m) => m.key === key)!.label.toLowerCase()}`;
              return key === "files" || !live ? <button key={key} type="button" className="icon-button" disabled={!live} aria-label={label}><Icon size={22} aria-hidden="true" /></button> : (
                <label key={key} className="icon-button">
                  <Icon size={22} aria-hidden="true" />
                  <input type="file" className="sr-only" aria-label={label} accept={ACCEPT[key]} onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />
                </label>
              );
            })}
            <input aria-label="Message" disabled={!live || !(rules.text || rules.links)} placeholder={!live ? "Chat opens soon" : rules.links ? "Message or link" : "Message"} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
            <button className="icon-button send" disabled={!live} aria-label="Send"><Send size={20} aria-hidden="true" /></button>
          </form>
        ) : null}
      </div>
    </>
  );
}
