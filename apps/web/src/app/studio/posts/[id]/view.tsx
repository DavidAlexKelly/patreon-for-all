"use client";

import { PostForm } from "@/components/post-form";
import { Studio } from "@/components/studio";
import { ButtonLink, Empty } from "@/components/ui";
import { Waiting } from "@/components/guard";
import { useSlice, useStore } from "@/lib/store";
import type { Creator } from "@app/shared/types";

/** The id "new" starts an empty post. */
export function EditPost({ id }: { id: string }) {
  return <Studio title={id === "new" ? "New post" : "Edit post"}>{(c) => {
    if (id === "new") return <PostForm key="new" creator={c} />;
    return <Existing key={id} id={id} creator={c} />;
  }}</Studio>;
}

function Existing({ id, creator }: { id: string; creator: Creator }) {
  const s = useStore(), { status } = useSlice(`studio/post/${encodeURIComponent(id)}`), p = s.posts.find((x) => x.id === id);
  if (status === "missing") return <Empty title="We can't find that post" action={<ButtonLink href="/studio/posts">See all posts</ButtonLink>} />;
  return p?.body ? <PostForm creator={creator} post={p} /> : <Waiting />;
}
