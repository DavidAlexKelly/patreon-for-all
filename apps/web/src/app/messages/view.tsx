"use client";

import { ArrowLeft, Send } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { SignedIn } from "@/components/guard";
import { ReportButton } from "@/components/post";
import { Face } from "@/components/print";
import { Button, ButtonLink, Empty, IconButton, cx, inputClass } from "@/components/ui";
import { limits } from "@/config";
import { dateTime, shortDate } from "@/lib/format";
import { actions, useStore } from "@/lib/store";
import type { Thread, User } from "@/lib/types";

export function Messages({ thread }: { thread?: string }) {
  const s = useStore();
  return (
    <SignedIn>{(v) => {
      const threads = s.threads.filter((t) => t.users.includes(v.id)).sort((a, b) => (b.messages.at(-1)?.at ?? "9").localeCompare(a.messages.at(-1)?.at ?? "9"));
      const open = threads.find((t) => t.id === thread);
      const other = (t: Thread) => s.users.find((u) => u.id === t.users.find((x) => x !== v.id));
      if (!threads.length) return <div className="wrap py-10"><h1 className="mb-8 text-5xl">Messages</h1><Empty title="No messages yet" action={<ButtonLink href="/explore">Find a creator</ButtonLink>}>Open a creator&apos;s page and choose Message to start a conversation.</Empty></div>;
      return (
        <div className="wrap py-6 md:py-10">
          <h1 className={cx("mb-6 text-5xl", open && "hidden md:block")}>Messages</h1>
          <div className="grid h-[calc(100dvh-12rem)] min-h-96 overflow-hidden rounded-xl border-2 border-line md:h-[38rem] md:grid-cols-[19rem_1fr]">
            <ul aria-label="Conversations" className={cx("overflow-y-auto border-line md:border-r-2", open && "hidden md:block")}>
              {threads.map((t) => {
                const u = other(t), last = t.messages.at(-1), unread = (t.readBy[v.id] ?? 0) < t.messages.length;
                return <li key={t.id}><Link href={`/messages?t=${t.id}`} aria-current={t.id === open?.id ? "true" : undefined} className="flex items-center gap-3 p-4 hover:bg-wash aria-[current=true]:bg-wash">
                  <Face name={u?.name ?? "?"} size={44} />
                  <span className="min-w-0 flex-1"><span className="flex justify-between gap-2"><strong className="truncate">{u?.name ?? "Closed account"}</strong>{last && <span className="shrink-0 text-sm text-soft">{shortDate(last.at)}</span>}</span><span className={cx("block truncate text-sm", unread ? "font-bold" : "text-soft")}>{unread && <span className="sr-only">Unread: </span>}{last?.text ?? "No messages yet"}</span></span>
                  {unread && <span aria-hidden className="size-3 shrink-0 rounded-full bg-pink" />}
                </Link></li>;
              })}
            </ul>
            {open ? <Conversation key={open.id} t={open} me={v} other={other(open)} /> : <p className="hidden place-content-center text-soft md:grid">Choose a conversation</p>}
          </div>
        </div>
      );
    }}</SignedIn>
  );
}

function Conversation({ t, me, other }: { t: Thread; me: User; other?: User }) {
  const s = useStore();
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const blocked = s.blocks.some((b) => b.by === me.id && b.userId === other?.id);
  const blockedMe = s.blocks.some((b) => b.by === other?.id && b.userId === me.id);
  const count = t.messages.length;
  useEffect(() => {
    if ((t.readBy[me.id] ?? 0) < count) actions.markRead(t.id);
    const box = end.current?.parentElement;
    if (box) box.scrollTop = box.scrollHeight;
  }, [t.id, t.readBy, me.id, count]);
  const send = () => { if (text.trim()) { actions.send(t.id, text); setText(""); } };
  return (
    <section aria-label={`Conversation with ${other?.name ?? "closed account"}`} className="flex min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b-2 border-line p-3">
        <Link href="/messages" aria-label="All conversations" className="grid size-11 place-items-center md:hidden"><ArrowLeft /></Link>
        <h2 className="mr-auto text-xl">{other?.name ?? "Closed account"}</h2>
        {other && <><ReportButton targetType="message" targetId={t.id} targetLabel={`Conversation with ${other.name}`} href="/admin" /><Button small look="quiet" onClick={() => actions.toggleBlock(other.id)}>{blocked ? "Unblock" : "Block"}</Button></>}
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4" role="log" tabIndex={0} aria-label="Messages">
        {t.messages.map((m) => (
          <div key={m.id} className={cx("max-w-[85%] sm:max-w-md", m.from === me.id && "ml-auto")}>
            <p className={cx("w-fit rounded-xl px-4 py-2.5 break-words whitespace-pre-wrap", m.from === me.id ? "ml-auto bg-blue text-white" : "bg-wash")}>{m.text}</p>
            <p className={cx("mt-1 text-xs text-soft", m.from === me.id && "text-right")}>{dateTime(m.at)}</p>
          </div>
        ))}
        {!count && <p className="text-soft">Say hello. {other?.name} will get a notification.</p>}
        <div ref={end} />
      </div>
      {blocked || blockedMe || !other ? <p className="border-t-2 border-line p-4">{blocked ? "You've blocked this person. Unblock them to send a message." : "You can't send messages to this person."}</p> : (
        <form className="flex items-end gap-2 border-t-2 border-line p-3" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <textarea aria-label="Your message" placeholder="Write a message" rows={1} maxLength={limits.messageLength} value={text} onChange={(e) => setText(e.target.value)} className={cx(inputClass, "field-sizing-content max-h-36")}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
          <IconButton label="Send" type="submit" disabled={!text.trim()} className="bg-blue text-white hover:bg-deep"><Send size={20} /></IconButton>
        </form>
      )}
    </section>
  );
}
