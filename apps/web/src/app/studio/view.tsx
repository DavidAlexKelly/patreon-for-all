"use client";

import { Check, Plus } from "lucide-react";
import Link from "next/link";
import { SplitBar } from "@/components/split";
import { Studio } from "@/components/studio";
import { ButtonLink } from "@/components/ui";
import { waitingPence } from "@app/shared/billing";
import { minPayoutPence, payoutDay } from "@app/shared/config";
import { addMonths } from "@app/shared/billing";
import { dateTime, fullDate, money, moneyExact, monthName } from "@app/shared/format";
import { useStore } from "@/lib/store";

export function Overview() {
  const s = useStore();
  return <Studio title="Overview" action={<ButtonLink href="/studio/posts/new"><Plus size={18} />New post</ButtonLink>}>{(c) => {
    const [month] = s.earnings;
    const members = s.members;
    const paying = members.filter((m) => m.tierId).length, free = members.filter((m) => m.status === "free").length;
    const posts = s.posts.filter((p) => p.creatorId === c.id);
    const soon = posts.filter((p) => p.status !== "published").sort((a, b) => a.date.localeCompare(b.date));
    const comments = s.comments.filter((x) => x.userId && x.userId !== c.userId && posts.some((p) => p.id === x.postId)).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 4);
    const steps = [
      { done: !!c.about, label: "Write about yourself", href: "/studio/page" }, { done: s.tiers.some((t) => t.creatorId === c.id && !t.archived), label: "Add a membership tier", href: "/studio/tiers" },
      { done: posts.some((p) => p.status === "published"), label: "Publish your first post", href: "/studio/posts/new" }, { done: c.payoutsReady, label: "Set up payouts", href: "/studio/settings" },
    ];
    return (
      <div className="space-y-12">
        {steps.some((x) => !x.done) && <section className="rounded-xl bg-butter p-6"><h2 className="text-2xl">Get your page ready</h2><ul className="mt-3">{steps.map((x) => <li key={x.label} className="flex min-h-11 items-center gap-3"><span aria-hidden className={`grid size-6 place-items-center rounded-full border-2 border-ink ${x.done ? "bg-ink text-white" : ""}`}>{x.done && <Check size={15} />}</span>{x.done ? <span className="line-through">{x.label}<span className="sr-only"> (done)</span></span> : <Link href={x.href} className="font-bold underline">{x.label}</Link>}</li>)}</ul></section>}
        {month && <section aria-labelledby="money"><h2 id="money" className="text-xl">Yours in {monthName(month.id)}</h2><p className="mt-1 mb-5 font-display text-6xl font-bold sm:text-7xl">{moneyExact(month.split.creator)}</p><SplitBar split={month.split} creatorLabel="You" /><p className="mt-4">{month.payoutDate || waitingPence(s.earnings) >= minPayoutPence ? <>{month.payoutDate ? "Paid out" : "Due to be paid"}: <strong>{fullDate(month.payoutDate ?? addMonths(new Date(month.id), 1, payoutDay))}</strong>.</> : <><strong>{moneyExact(waitingPence(s.earnings))}</strong> is waiting. We pay out once it reaches {money(minPayoutPence)}.</>} <Link className="font-bold text-blue underline" href="/studio/earnings">See all earnings</Link></p></section>}
        <section aria-labelledby="people"><h2 id="people" className="text-2xl">Members</h2><p className="mt-2 text-lg"><strong>{paying}</strong> paying and <strong>{free}</strong> free. <Link className="font-bold text-blue underline" href="/studio/members">See your members</Link></p></section>
        <div className="grid gap-12 md:grid-cols-2">
          <section aria-labelledby="soon"><h2 id="soon" className="text-2xl">Coming up</h2>{soon.length ? <ul className="mt-3 divide-y-2 divide-line">{soon.map((p) => <li key={p.id} className="py-3"><Link href={`/studio/posts/${p.id}`} className="font-bold hover:underline">{p.title}</Link><span className="block text-sm text-soft">{p.status === "draft" ? "Draft" : `Goes out ${dateTime(p.date)}`}</span></li>)}</ul> : <p className="mt-3 text-soft">Nothing scheduled. Drafts and scheduled posts appear here.</p>}</section>
          <section aria-labelledby="recent"><h2 id="recent" className="text-2xl">Latest comments</h2>{comments.length ? <ul className="mt-3 divide-y-2 divide-line">{comments.map((x) => <li key={x.id} className="py-3"><Link href={`/p/${x.postId}`} className="hover:underline"><strong>{s.people.find((u) => u.id === x.userId)?.name}</strong>: {x.text}</Link></li>)}</ul> : <p className="mt-3 text-soft">When members comment, you&apos;ll see it here.</p>}</section>
        </div>
      </div>
    );
  }}</Studio>;
}
