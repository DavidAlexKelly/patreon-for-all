"use client";

import { useState } from "react";
import { SignedIn } from "@/components/guard";
import { PostCard, kinds } from "@/components/post";
import { ButtonLink, Empty, Select } from "@/components/ui";
import { canOpen } from "@/lib/access";
import { useStore } from "@/lib/store";
import type { PostKind } from "@/lib/types";

export function Feed() {
  const s = useStore();
  const [kind, setKind] = useState<PostKind | "">("");
  const [creator, setCreator] = useState("");
  const [openOnly, setOpenOnly] = useState(false);
  return (
    <SignedIn>{(v) => {
      const ids = new Set([...s.follows.filter((f) => f.userId === v.id).map((f) => f.creatorId), ...s.memberships.filter((m) => m.userId === v.id).map((m) => m.creatorId)]);
      const mine = s.creators.filter((c) => ids.has(c.id));
      const posts = s.posts.filter((p) => ids.has(p.creatorId) && p.status === "published" && (!kind || p.kind === kind) && (!creator || p.creatorId === creator) && (!openOnly || canOpen(s, p))).sort((a, b) => b.date.localeCompare(a.date));
      return (
        <div className="wrap max-w-4xl py-10">
          <h1 className="text-5xl">Hello, {v.name.split(" ")[0]}</h1>
          {!ids.size ? <div className="mt-8"><Empty title="Join someone to fill this page" action={<ButtonLink href="/explore">Find a creator</ButtonLink>}>New posts from everyone you join appear here, newest first. Joining can be free.</Empty></div> : (
            <>
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <Select aria-label="Creator" className="max-w-56" value={creator} onChange={(e) => setCreator(e.target.value)}><option value="">Everyone</option>{mine.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
                <Select aria-label="Type of post" className="max-w-44" value={kind} onChange={(e) => setKind(e.target.value as PostKind | "")}><option value="">Every type</option>{Object.entries(kinds).map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}</Select>
                <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5 accent-blue" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} />Only posts I can open</label>
              </div>
              {posts.length ? posts.map((p) => <PostCard key={p.id} post={p} />) : <div className="mt-8"><Empty title="No posts match those filters">Choose another creator or type.</Empty></div>}
            </>
          )}
        </div>
      );
    }}</SignedIn>
  );
}
