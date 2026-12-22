"use client";

import { Check, Mail, Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import NotFound from "@/app/not-found";
import { Waiting } from "@/components/guard";
import { PostCard, ReportButton } from "@/components/post";
import { Print } from "@/components/print";
import { Button, ButtonLink, Empty, Tabs, say } from "@/components/ui";
import { membershipFor } from "@/lib/access";
import { withVat } from "@/lib/billing";
import { money, plural, safeUrl } from "@/lib/format";
import { actions, useReady, useStore, useViewer } from "@/lib/store";

export function CreatorView({ slug }: { slug: string }) {
  const s = useStore();
  const viewer = useViewer();
  const router = useRouter();
  const ready = useReady();
  const [tab, setTab] = useState("posts");
  const [col, setCol] = useState<string | null>(null);
  const c = s.creators.find((x) => x.slug === slug);
  if (!c) return ready ? <NotFound /> : <Waiting />;
  const tiers = s.tiers.filter((t) => t.creatorId === c.id && !t.archived);
  const posts = s.posts.filter((p) => p.creatorId === c.id && p.status === "published").sort((a, b) => b.date.localeCompare(a.date));
  const cols = s.collections.filter((x) => x.creatorId === c.id);
  const mine = membershipFor(s, c.id);
  const follows = !!viewer && s.follows.some((f) => f.userId === viewer.id && f.creatorId === c.id);
  const own = viewer?.creatorId === c.id;
  const shown = tab === "collections" && col ? posts.filter((p) => p.collectionId === col) : posts;
  const canMessage = viewer && !own && (c.messagesFrom === "anyone" || (c.messagesFrom === "members" && (mine || follows)));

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
              : viewer ? <Button look="line" onClick={() => { actions.toggleFollow(c.id); say(follows ? `You left ${c.name}` : `You joined ${c.name} for free`); }}>{follows ? "Leave free membership" : "Join for free"}</Button>
              : <ButtonLink href={`/signin?next=/c/${c.slug}`} look="line">Join for free</ButtonLink>}
            {canMessage && <Button look="quiet" onClick={() => router.push(`/messages?t=${actions.openThread(c.userId)}`)}><Mail size={18} />Message</Button>}
          </div>
          <div className="mt-8 lg:hidden">{tierList}</div>
          <div className="mt-8">
            <Tabs label="Sections" value={tab} onChange={setTab} items={[{ id: "posts", label: "Posts" }, ...(cols.length ? [{ id: "collections", label: "Collections" }] : []), { id: "about", label: "About" }]} />
          </div>
          {tab === "about" ? (
            <div className="max-w-2xl py-8 text-lg">
              {c.about ? c.about.split("\n\n").map((p) => <p key={p} className="mb-4">{p}</p>) : <p className="text-soft">{c.person} hasn&apos;t written anything here yet.</p>}
              <ul className="mt-6 space-y-2">{c.links.map((l) => { const h = safeUrl(l.url); return h && <li key={l.url}><a href={h} rel="noopener noreferrer nofollow" target="_blank" className="font-bold text-blue underline underline-offset-4">{l.label}</a></li>; })}</ul>
              {!own && <div className="mt-8"><ReportButton targetType="creator" targetId={c.id} targetLabel={c.name} href={`/c/${c.slug}`} /></div>}
            </div>
          ) : (
            <>
              {tab === "collections" && (
                <ul className="mt-6 grid gap-3 sm:grid-cols-2">{cols.map((x) => (
                  <li key={x.id}><button type="button" aria-pressed={col === x.id} onClick={() => setCol(col === x.id ? null : x.id)} className="w-full rounded-ctl bg-wash p-4 text-left hover:bg-line aria-pressed:bg-yellow">
                    <strong className="font-display text-xl">{x.name}</strong><span className="block">{x.description}</span><span className="text-sm">{plural(posts.filter((p) => p.collectionId === x.id).length, "post")}</span>
                  </button></li>
                ))}</ul>
              )}
              {(tab === "posts" || col) && (shown.length ? shown.map((p) => <PostCard key={p.id} post={p} showCreator={false} />) : <div className="py-8"><Empty title="Nothing posted here yet">Join for free and you&apos;ll hear about the first post.</Empty></div>)}
            </>
          )}
        </div>
        <aside className="hidden lg:block">{tierList}</aside>
      </div>
    </>
  );
}
