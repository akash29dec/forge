import { useState, type FormEvent } from "react";
import { ChevronRight, FileText, Image, MessagesSquare, Play, Send, Video } from "lucide-react";
import { CHAT_MEDIA, type AppPersonal, type AppSettings, type ChatMedia } from "@/lib/student-app/config";
import { Empty, EmptyScreen, initials } from "./components";
import { isPreview } from "./lib/mode";
import { hrefFor } from "./lib/route";
import type { ScreenProps } from "./screens";

/*
 * Group chat: the screens and the academy's sending rules. Messages are not
 * connected yet, so outside the App designer's preview the groups are shown
 * empty and nothing can be sent.
 */

interface Message { from: string | null; text: string; at: string; media?: "pictures" | "videos" }
const SAMPLE: Message[] = [
  { from: "Meera Nair", text: "Lovely energy today! Please practise the last two counts slowly at home.", at: "6:42 pm" },
  { from: "Meera Nair", text: "Here is the full sequence.", at: "6:44 pm", media: "videos" },
  { from: "Kabir S.", text: "Thank you ma'am. Do we wear the red dupatta on Saturday?", at: "7:10 pm" },
  { from: "Meera Nair", text: "Yes, red. Reach by 5 pm.", at: "7:12 pm" },
];
const MEDIA_ICONS = { pictures: Image, videos: Video, files: FileText } as const;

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
          <span className="row-main"><b>{g.name}</b><small>{isPreview() ? "Meera Nair: Yes, red. Reach by 5 pm." : g.note}</small></span>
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
  const group = groupsFor(content.settings, me, data.brand?.name ?? "Academy").find((g) => g.id === id);
  if (!group) return <Empty>You are not in this group.</Empty>;
  const rules = content.settings.extras.chat.students;
  const live = isPreview();
  const send = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setOwn([...own, { from: null, text: text.trim(), at: "now" }]);
    setText("");
  };
  return (
    <>
      <p className="chat-note">{rulesText(rules)}</p>
      <div className="thread">
        {live ? [...SAMPLE, ...own].map((m, i) => (
          <div key={i} className={`bubble${m.from ? "" : " own"}`}>
            {m.from ? <b>{m.from}</b> : null}
            {m.media ? <div className="thumb bg-ocean"><span><Play size={20} aria-hidden="true" /></span></div> : null}
            {m.text}<time>{m.at}</time>
          </div>
        )) : <EmptyScreen icon={MessagesSquare} title="Chat opens soon">Your group is ready. The academy will tell you when messages start.</EmptyScreen>}
      </div>
      {live && (rules.text || rules.links) ? (
        <form className="composer" onSubmit={send}>
          {(["pictures", "videos", "files"] as const).filter((key) => rules[key]).map((key) => {
            const Icon = MEDIA_ICONS[key];
            return <button key={key} type="button" className="icon-button" aria-label={`Send ${CHAT_MEDIA.find((m) => m.key === key)!.label.toLowerCase()}`}><Icon size={22} aria-hidden="true" /></button>;
          })}
          <input aria-label="Message" placeholder={rules.links ? "Message or link" : "Message"} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
          <button className="icon-button send" aria-label="Send"><Send size={20} aria-hidden="true" /></button>
        </form>
      ) : null}
    </>
  );
}
