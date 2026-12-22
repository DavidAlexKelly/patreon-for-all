"use client";

import { PostForm } from "@/components/post-form";
import { Studio } from "@/components/studio";
import { ButtonLink, Empty } from "@/components/ui";
import { useStore } from "@/lib/store";

/** The id "new" starts an empty post. */
export function EditPost({ id }: { id: string }) {
  const s = useStore();
  return <Studio title={id === "new" ? "New post" : "Edit post"}>{(c) => {
    if (id === "new") return <PostForm key="new" creator={c} />;
    const p = s.posts.find((x) => x.id === id && x.creatorId === c.id);
    return p ? <PostForm key={id} creator={c} post={p} /> : <Empty title="We can't find that post" action={<ButtonLink href="/studio/posts">See all posts</ButtonLink>} />;
  }}</Studio>;
}
