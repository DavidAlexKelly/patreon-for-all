"use client";

import { Pencil } from "lucide-react";
import Link from "next/link";
import NotFound from "@/app/not-found";
import { Waiting } from "@/components/guard";
import { Comments, DocView, LikeButton, Locked, PostMedia, ReportButton } from "@/components/post";
import { CreatorFace } from "@/components/print";
import { ButtonLink, Tag } from "@/components/ui";
import { accessLabel, canOpen } from "@/lib/access";
import { fullDate } from "@/lib/format";
import { useReady, useStore, useViewer } from "@/lib/store";

export function PostView({ id }: { id: string }) {
  const s = useStore();
  const viewer = useViewer();
  const ready = useReady();
  const p = s.posts.find((x) => x.id === id);
  const c = s.creators.find((x) => x.id === p?.creatorId);
  if (!p && !ready) return <Waiting />;
  if (!p || !c) return <NotFound />;
  const own = viewer?.creatorId === c.id;
  const open = canOpen(s, p);
  if (p.status !== "published" && !open) return ready ? <NotFound /> : <Waiting />;
  return (
    <article className="wrap max-w-4xl py-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href={`/c/${c.slug}`} className="flex items-center gap-3 font-bold hover:underline"><CreatorFace motif={c.motif} slug={c.slug} size={44} />{c.name}</Link>
        {own && <ButtonLink look="line" small href={`/studio/posts/${p.id}`}><Pencil size={16} />Edit</ButtonLink>}
      </div>
      <h1 className="mt-6 text-4xl sm:text-6xl">{p.title}</h1>
      <p className="mt-4 mb-8 flex flex-wrap items-center gap-3 text-soft">{fullDate(p.date)}<Tag tone={p.access.type === "public" ? "blue" : "pink"}>{accessLabel(p, s.tiers)}</Tag>{p.status !== "published" && <Tag tone="yellow">{p.status === "draft" ? "Draft" : "Scheduled"}</Tag>}</p>
      {!ready && !open ? <div className="h-80 rounded-xl bg-wash" /> : open ? (
        <>
          <PostMedia post={p} />
          <div className="mt-8"><DocView node={p.body} /></div>
          <div className="mt-10 mb-12 flex flex-wrap items-center gap-4 border-y-2 border-line py-4"><LikeButton post={p} />{!own && <ReportButton targetType="post" targetId={p.id} targetLabel={p.title} href={`/p/${p.id}`} />}</div>
          <Comments post={p} />
        </>
      ) : <Locked post={p} />}
    </article>
  );
}
