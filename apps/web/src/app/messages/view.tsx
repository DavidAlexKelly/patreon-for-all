"use client";

import { ArrowLeft, Send } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { SignedIn } from "@/components/guard";
import { ReportButton } from "@/components/post";
import { Face } from "@/components/print";
import { BusyButton, ButtonLink, Empty, IconButton, cx, inputClass, useSubmit } from "@/components/ui";
import { limits } from "@app/shared/config";
import { dateTime, shortDate } from "@app/shared/format";
import { actions, useSlice, useStore } from "@/lib/store";
import type { Person, Thread, User } from "@app/shared/types";

export function Messages({ thread }: { thread?: string }) {
  const s = useStore();
  useSlice(s.viewer && thread ? "threads" : null);
  return (
    <SignedIn load={thread ? `thread/${encodeURIComponent(thread)}` : "threads"}>{(v) => {
      const threads = [...s.threads].sort((a, b) => (b.last?.at ?? "9").localeCompare(a.last?.at ?? "9"));
      const open = threads.find((t) => t.id === thread);
      const other = (t: Thread) => s.people.find((u) => u.id === t.otherId);
      if (!threads.length) return <div className="wrap py-10"><h1 className="mb-8 text-5xl">Messages</h1><Empty title="No messages yet" action={<ButtonLink href="/explore">Find a creator</ButtonLink>}>Open a creator&apos;s page and choose Message to start a conversation.</Empty></div>;
      return (
        <div className="wrap py-6 md:py-10">
          <h1 className={cx("mb-6 text-5xl", open && "hidden md:block")}>Messages</h1>
          <div className="grid h-[calc(100dvh-12rem)] min-h-96 overflow-hidden rounded-xl border-2 border-line md:h-[38rem] md:grid-cols-[19rem_1fr]">
            <ul aria-label="Conversations" className={cx("overflow-y-auto border-line md:border-r-2", open && "hidden md:block")}>
              {threads.map((t) => {
                const u = other(t), last = t.last, unread = t.unread;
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

function Conversation({ t, me, other }: { t: Thread; me: User; other?: Person }) {
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const blocked = t.closed === "you_blocked", messages = t.messages ?? [], count = messages.length, unread = t.unread;
  useEffect(() => {
    if (unread) void actions.markRead(t.id);
    const box = end.current?.parentElement;
    if (box) box.scrollTop = box.scrollHeight;
  }, [t.id, unread, count]);
  const [busy, submit] = useSubmit(async () => { if (text.trim() && (await actions.send(t.id, text))) setText(""); });
  return (
    <section aria-label={`Conversation with ${other?.name ?? "closed account"}`} className="flex min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b-2 border-line p-3">
        <Link href="/messages" aria-label="All conversations" className="grid size-11 place-items-center md:hidden"><ArrowLeft /></Link>
        <h2 className="mr-auto text-xl">{other?.name ?? "Closed account"}</h2>
        {other && <><ReportButton targetType="message" targetId={t.id} /><BusyButton small look="quiet" onClick={() => actions.block(t.id, !blocked)}>{blocked ? "Unblock" : "Block"}</BusyButton></>}
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4" role="log" tabIndex={0} aria-label="Messages">
        {messages.map((m) => (
          <div key={m.id} className={cx("max-w-[85%] sm:max-w-md", m.from === me.id && "ml-auto")}>
            <p className={cx("w-fit rounded-xl px-4 py-2.5 break-words whitespace-pre-wrap", m.from === me.id ? "ml-auto bg-blue text-white" : "bg-wash")}>{m.text}</p>
            <p className={cx("mt-1 text-xs text-soft", m.from === me.id && "text-right")}>{dateTime(m.at)}</p>
          </div>
        ))}
        {!count && <p className="text-soft">Say hello. {other?.name} will get a notification.</p>}
        <div ref={end} />
      </div>
      {t.closed || !other ? <p className="border-t-2 border-line p-4">{blocked ? "You've blocked this person. Unblock them to send a message." : "You can't send messages to this person."}</p> : (
        <form className="flex items-end gap-2 border-t-2 border-line p-3" onSubmit={submit}>
          <textarea aria-label="Your message" placeholder="Write a message" rows={1} maxLength={limits.messageLength} value={text} onChange={(e) => setText(e.target.value)} className={cx(inputClass, "field-sizing-content max-h-36")}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) submit(e); }} />
          <IconButton label="Send" type="submit" disabled={busy || !text.trim()} className="bg-blue text-white hover:bg-deep"><Send size={20} /></IconButton>
        </form>
      )}
    </section>
  );
}
