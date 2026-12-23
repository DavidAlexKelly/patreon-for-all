"use client";

import { Check, Mail, Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Waiting, notReady } from "@/components/guard";
import { PostCard, ReportButton } from "@/components/post";
import { Print } from "@/components/print";
import { BusyButton, ButtonLink, Empty, Tabs, say } from "@/components/ui";
import { withVat } from "@app/shared/billing";
import { hasPaidAccess } from "@app/shared/access";
import { money, plural, safeUrl } from "@app/shared/format";
import { actions, joined, useSlice, useStore, useViewer } from "@/lib/store";

export function CreatorView({ slug }: { slug: string }) {
  const s = useStore();
  const viewer = useViewer();
  const router = useRouter();
  const [tab, setTab] = useState("posts");
  const [col, setCol] = useState<string | null>(null);
  const page = useSlice(`creator/${encodeURIComponent(slug)}`), inCol = useSlice(tab === "collections" && col ? `collection/${col}` : null);
  const wait = notReady(page);
  if (wait) return wait;
  const c = s.creators.find((x) => x.slug === slug);
  if (!c) return <Waiting />;
  const tiers = s.tiers.filter((t) => t.creatorId === c.id && !t.archived);
  const cols = s.collections.filter((x) => x.creatorId === c.id);
  const mine = joined(s, c.id);
  const follows = s.follows.includes(c.id);
  const own = viewer?.creatorId === c.id;
  const from = tab === "collections" ? inCol : page;
  const shown = from.ids.flatMap((id) => s.posts.find((p) => p.id === id) ?? []);
  const canMessage = viewer && !own && (c.messagesFrom === "anyone" || (c.messagesFrom === "members" && (mine || follows)));

  const offers = s.offers.filter((f) => f.creatorId === c.id && !f.closed), takes = offers.length > 0 && (c.commissions === "open" || c.commissions === "full");
  const shutOut = c.commissionsFrom === "members" && !(mine && hasPaidAccess(mine, new Date()));

  const tierList = tiers.length > 0 && (
    <section aria-labelledby="tiers">
      <h2 id="tiers" className="text-2xl">Memberships</h2>
      <ul className="mt-4 divide-y-2 divide-line border-y-2 border-line">
        {tiers.map((t) => {
          const current = mine?.tierId === t.id;
          return (
            <li key={t.id} className="py-5">
              <div className="flex items-baseline justify-between gap-3"><h3 className="text-xl">{t.name}</h3><p className="shrink-0"><strong className="font-display text-xl">{money(withVat(t.pricePence))}</strong> <span className="text-sm text-soft">a month</span></p></div>
              <p className="mt-1 text-soft">{t.description}</p>
              <ul className="my-3 space-y-1">{t.benefits.map((b) => <li key={b} className="flex gap-2"><Check size={18} aria-hidden className="mt-0.5 shrink-0 text-blue" />{b}</li>)}</ul>
              {own ? null : current ? <p className="font-bold">You&apos;re on this membership</p> : <ButtonLink look={mine ? "line" : "main"} className="w-full" href={mine ? "/memberships" : `/c/${c.slug}/join?tier=${t.id}`}>{mine ? "Change to this" : `Join ${t.name}`}</ButtonLink>}
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-sm text-soft">Prices include VAT. Cancel online at any time.</p>
    </section>
  );

  return (
    <>
      <Print motif={c.motif} seed={c.slug} className="h-44 w-full sm:h-72" />
      <div className="wrap grid gap-x-14 gap-y-10 pt-8 lg:grid-cols-[1fr_21rem]">
        <div className="min-w-0">
          <h1 className="text-5xl sm:text-6xl">{c.name}</h1>
          <p className="mt-3 text-xl">{c.tagline}</p>
          <p className="mt-1 text-soft">{c.category} by {c.person}</p>
          <div className="mt-5 flex flex-wrap gap-2">
            {own ? <ButtonLink href="/studio/page" look="line"><Pencil size={18} />Edit page</ButtonLink>
              : mine ? <ButtonLink href="/memberships" look="line">Manage membership</ButtonLink>
              : viewer ? <BusyButton look="line" onClick={async () => { if (await actions.follow(c.id, !follows)) { await page.retry(); say(follows ? `You left ${c.name}` : `You joined ${c.name} for free`); } }}>{follows ? "Leave free membership" : "Join for free"}</BusyButton>
              : <ButtonLink href={`/signin?next=/c/${c.slug}`} look="line">Join for free</ButtonLink>}
            {canMessage && <BusyButton look="quiet" onClick={async () => { const t = await actions.openThread(c.id); if (t) router.push(`/messages?t=${t.id}`); }}><Mail size={18} />Message</BusyButton>}
          </div>
          <div className="mt-8 lg:hidden">{tierList}</div>
          <div className="mt-8">
            <Tabs label="Sections" value={tab} onChange={setTab} items={[{ id: "posts", label: "Posts" }, ...(cols.length ? [{ id: "collections", label: "Collections" }] : []), ...(takes ? [{ id: "commissions", label: "Commissions" }] : []), { id: "about", label: "About" }]} />
          </div>
          {tab === "commissions" ? (
            <section aria-label="Commissions" className="py-8">
              <p className="max-w-2xl text-lg">{c.person} makes one-off pieces to order. {c.commissions === "full" ? <strong>They&apos;re fully booked at the moment.</strong> : c.commissionsFrom === "members" ? "Paying members can ask for one." : "Ask for one, and they'll send you a price."}</p>
              <ul className="mt-6 divide-y-2 divide-line border-y-2 border-line">{offers.map((f) => (
                <li key={f.id} className="grid items-center gap-x-8 gap-y-4 py-6 sm:grid-cols-[1fr_auto]">
                  <div><h2 className="text-2xl">{f.title}</h2>{f.description && <p className="mt-1 whitespace-pre-wrap">{f.description}</p>}<p className="mt-2 text-soft">Usually ready in {plural(f.days, "day")}. {f.changes ? `${plural(f.changes, "round of changes", "rounds of changes")} included.` : "Changes aren't included."}</p></div>
                  <div className="sm:text-right"><p className="mb-3">From <strong className="font-display text-xl">{money(withVat(f.pricePence))}</strong></p>
                    {!own && c.commissions === "open" && (shutOut ? <ButtonLink look="line" href={`/c/${c.slug}/join`}>Join to ask</ButtonLink> : <ButtonLink href={`/c/${c.slug}/commission?offer=${f.id}`}>Ask for this</ButtonLink>)}</div>
                </li>
              ))}</ul>
              <p className="mt-3 text-sm text-soft">Prices include VAT. We hold your money until you approve the work.</p>
              {own && <div className="mt-4"><ButtonLink look="line" href="/studio/commissions">Edit commissions</ButtonLink></div>}
            </section>
          ) : tab === "about" ? (
            <div className="max-w-2xl py-8 text-lg">
              {c.about ? c.about.split("\n\n").map((p) => <p key={p} className="mb-4">{p}</p>) : <p className="text-soft">{c.person} hasn&apos;t written anything here yet.</p>}
              <ul className="mt-6 space-y-2">{c.links.map((l) => { const h = safeUrl(l.url); return h && <li key={l.url}><a href={h} rel="noopener noreferrer nofollow" target="_blank" className="font-bold text-blue underline underline-offset-4">{l.label}</a></li>; })}</ul>
              {!own && <div className="mt-8"><ReportButton targetType="creator" targetId={c.id} /></div>}
            </div>
          ) : (
            <>
              {tab === "collections" && (
                <ul className="mt-6 grid gap-3 sm:grid-cols-2">{cols.map((x) => (
                  <li key={x.id}><button type="button" aria-pressed={col === x.id} onClick={() => setCol(col === x.id ? null : x.id)} className="w-full rounded-ctl bg-wash p-4 text-left hover:bg-line aria-pressed:bg-yellow">
                    <strong className="font-display text-xl">{x.name}</strong><span className="block">{x.description}</span>
                  </button></li>
                ))}</ul>
              )}
              {(tab === "posts" || col) && (from.status === "loading" ? <Waiting /> : shown.length ? <>{shown.map((p) => <PostCard key={p.id} post={p} showCreator={false} />)}{from.hasMore && <div className="py-8 text-center"><BusyButton look="line" onClick={from.more}>Show older posts</BusyButton></div>}</> : <div className="py-8"><Empty title="Nothing posted here yet">Join for free and you&apos;ll hear about the first post.</Empty></div>)}
            </>
          )}
        </div>
        <aside className="hidden lg:block">{tierList}</aside>
      </div>
    </>
  );
}
