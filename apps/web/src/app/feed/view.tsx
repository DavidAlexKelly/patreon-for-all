"use client";

import { useState } from "react";
import { SignedIn, notReady } from "@/components/guard";
import { PostCard, kinds } from "@/components/post";
import { BusyButton, ButtonLink, Empty, Select } from "@/components/ui";
import { useSlice, useStore } from "@/lib/store";
import type { PostKind } from "@app/shared/types";

export function Feed() {
  return <SignedIn>{(v) => (
    <div className="wrap max-w-4xl py-10">
      <h1 className="text-5xl">Hello, {v.name.split(" ")[0]}</h1>
      <Posts />
    </div>
  )}</SignedIn>;
}

function Posts() {
  const s = useStore();
  const [kind, setKind] = useState<PostKind | "">("");
  const [creator, setCreator] = useState("");
  const [openOnly, setOpenOnly] = useState(false);
  const query = new URLSearchParams({ ...(creator && { creator }), ...(kind && { kind }) }).toString();
  const page = useSlice(`feed${query && `?${query}`}`);
  const ids = new Set([...s.follows, ...s.memberships.map((m) => m.creatorId)]);
  if (!ids.size) return <div className="mt-8"><Empty title="Join someone to fill this page" action={<ButtonLink href="/explore">Find a creator</ButtonLink>}>New posts from everyone you join appear here, newest first. Joining can be free.</Empty></div>;
  const mine = s.creators.filter((c) => ids.has(c.id));
  const posts = page.ids.flatMap((id) => s.posts.find((p) => p.id === id) ?? []).filter((p) => !openOnly || p.open);
  return (
    <>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Select aria-label="Creator" className="max-w-56" value={creator} onChange={(e) => setCreator(e.target.value)}><option value="">Everyone</option>{mine.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
        <Select aria-label="Type of post" className="max-w-44" value={kind} onChange={(e) => setKind(e.target.value as PostKind | "")}><option value="">Every type</option>{Object.entries(kinds).map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}</Select>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5 accent-blue" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} />Only posts I can open</label>
      </div>
      {notReady(page) ?? (posts.length || page.hasMore ? posts.map((p) => <PostCard key={p.id} post={p} />) : <div className="mt-8"><Empty title="No posts to show">Choose another creator or type, or check back later.</Empty></div>)}
      {page.hasMore && <div className="py-8 text-center"><BusyButton look="line" onClick={page.more}>Show older posts</BusyButton></div>}
    </>
  );
}
