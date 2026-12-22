"use client";

import { Bell, CreditCard, Mail, MessageCircle, UserPlus } from "lucide-react";
import Link from "next/link";
import { SignedIn } from "@/components/guard";
import { Button, Empty, cx } from "@/components/ui";
import { dateTime } from "@/lib/format";
import { actions, useStore } from "@/lib/store";

const icons = { post: Bell, comment: MessageCircle, message: Mail, billing: CreditCard, member: UserPlus };
export function Notifications() {
  const s = useStore();
  return (
    <SignedIn>{(v) => {
      const list = s.notices.filter((n) => n.userId === v.id).sort((a, b) => b.at.localeCompare(a.at));
      return (
        <div className="wrap max-w-3xl py-10">
          <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-5xl">Notifications</h1>{list.some((n) => !n.read) && <Button look="line" small onClick={actions.readNotices}>Mark all as read</Button>}</div>
          {list.length ? <ul className="mt-6 divide-y-2 divide-line border-y-2 border-line">{list.map((n) => {
            const Icon = icons[n.type];
            return <li key={n.id}><Link href={n.href} className={cx("flex items-start gap-4 p-4 hover:bg-wash", !n.read && "bg-blush")}><Icon aria-hidden className="mt-0.5 shrink-0" /><span>{!n.read && <span className="sr-only">Unread: </span>}<span className={cx(!n.read && "font-bold")}>{n.text}</span><span className="block text-sm text-soft">{dateTime(n.at)}</span></span></Link></li>;
          })}</ul> : <div className="mt-8"><Empty title="Nothing new">New posts, replies and bills show up here.</Empty></div>}
          <Link href="/settings?tab=notifications" className="mt-6 inline-block font-bold text-blue underline">Choose what you hear about</Link>
        </div>
      );
    }}</SignedIn>
  );
}
