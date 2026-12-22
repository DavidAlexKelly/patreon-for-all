"use client";

import { Download, ExternalLink, FileText, Flag, Headphones, Heart, Image as ImageIcon, Link2, Lock, MessageCircle, Play, Type } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { limits } from "@/config";
import { accessLabel, canOpen, cheapestTierFor, membershipFor } from "@/lib/access";
import { download } from "@/lib/csv";
import { dateTime, fileSize, money, plural, safeUrl, shortDate } from "@/lib/format";
import { actions, useStore, useViewer } from "@/lib/store";
import type { Comment, DocNode, Post, PostKind, Report } from "@/lib/types";
import { withVat } from "@/lib/billing";
import { CreatorFace, Face, Print } from "./print";
import { Button, ButtonLink, Choice, Dialog, Field, Textarea, cx, say } from "./ui";

export const kinds: Record<PostKind, { label: string; Icon: typeof Play }> = {
  text: { label: "Writing", Icon: Type }, image: { label: "Picture", Icon: ImageIcon }, audio: { label: "Audio", Icon: Headphones },
  video: { label: "Video", Icon: Play }, file: { label: "File", Icon: FileText }, link: { label: "Link", Icon: Link2 },
};

/** Draws a saved document. Unknown nodes are skipped and nothing is inserted as raw HTML. */
export function DocView({ node }: { node: DocNode }): ReactNode {
  const kids = node.content?.map((c, i) => <DocView key={i} node={c} />);
  switch (node.type) {
    case "doc": return <div className="prose-doc">{kids}</div>;
    case "paragraph": return <p>{kids}</p>;
    case "heading": return node.attrs?.level === 3 ? <h3>{kids}</h3> : <h2>{kids}</h2>;
    case "bulletList": return <ul>{kids}</ul>;
    case "orderedList": return <ol>{kids}</ol>;
    case "listItem": return <li>{kids}</li>;
    case "blockquote": return <blockquote>{kids}</blockquote>;
    case "horizontalRule": return <hr className="border-line" />;
    case "hardBreak": return <br />;
    case "text":
      return (node.marks ?? []).reduce<ReactNode>((inner, m) => {
        if (m.type === "bold") return <strong>{inner}</strong>;
        if (m.type === "italic") return <em>{inner}</em>;
        if (m.type === "strike") return <s>{inner}</s>;
        if (m.type === "underline") return <u>{inner}</u>;
        if (m.type === "code") return <code>{inner}</code>;
        const href = m.type === "link" ? safeUrl(String(m.attrs?.href)) : null;
        return href ? <a href={href} rel="nofollow noopener noreferrer" target="_blank">{inner}</a> : inner;
      }, node.text);
    default: return null;
  }
}

export function PostCard({ post, showCreator = true }: { post: Post; showCreator?: boolean }) {
  const s = useStore();
  const c = s.creators.find((x) => x.id === post.creatorId);
  if (!c) return null;
  const open = canOpen(s, post);
  const { label, Icon } = kinds[post.kind];
  const comments = s.comments.filter((x) => x.postId === post.id).length;
  const likes = post.baseLikes + s.likes.filter((l) => l.postId === post.id).length;
  return (
    <article className="grid grid-cols-[6.5rem_1fr] gap-4 border-b-2 border-line py-6 sm:grid-cols-[13rem_1fr] sm:gap-6">
      <Link href={`/p/${post.id}`} tabIndex={-1} aria-hidden className="relative block aspect-square overflow-hidden rounded-ctl sm:aspect-4/3">
        <Print motif={c.motif} seed={post.id} className={cx("size-full", !open && "opacity-40 grayscale")} />
        <span className={cx("absolute bottom-2 left-2 grid size-9 place-items-center rounded-full", open ? "bg-white text-blue" : "bg-ink text-white")}>{open ? <Icon size={18} /> : <Lock size={18} />}</span>
      </Link>
      <div className="min-w-0">
        {showCreator && <Link href={`/c/${c.slug}`} className="mb-1.5 inline-flex items-center gap-2 text-sm font-bold hover:underline"><CreatorFace motif={c.motif} slug={c.slug} size={24} />{c.name}</Link>}
        <h3 className="text-xl sm:text-2xl"><Link href={`/p/${post.id}`} className="hover:underline">{post.title}</Link></h3>
        {open && <p className="mt-2 line-clamp-2 text-soft">{post.excerpt}</p>}
        <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-soft">
          <span>{label}, {shortDate(post.date)}</span>
          {!open && <span className="font-bold text-ink">For {post.access.type === "free" ? "members, free to join" : post.access.type === "paid" ? "paid members" : accessLabel(post, s.tiers)}</span>}
          {open && <span className="flex items-center gap-1"><Heart size={15} aria-hidden /><span className="sr-only">Likes</span>{likes}</span>}
          {open && comments > 0 && <span className="flex items-center gap-1"><MessageCircle size={15} aria-hidden /><span className="sr-only">Comments</span>{comments}</span>}
        </p>
      </div>
    </article>
  );
}

export function Locked({ post }: { post: Post }) {
  const s = useStore();
  const viewer = useViewer();
  const c = s.creators.find((x) => x.id === post.creatorId)!;
  const tier = cheapestTierFor(post, s.tiers);
  const upgrade = !!membershipFor(s, c.id);
  const next = `/p/${post.id}`;
  return (
    <div className="relative overflow-hidden rounded-xl">
      <Print motif={c.motif} seed={post.id} className="absolute inset-0 size-full opacity-25 grayscale" />
      <div className="relative flex min-h-80 flex-col items-center justify-center gap-4 p-8 text-center">
        <Lock size={32} aria-hidden />
        {post.access.type === "free" ? (
          <>
            <h2 className="max-w-md text-2xl">Join {c.name} for free to open this</h2>
            {viewer ? <Button onClick={() => { actions.toggleFollow(c.id); say(`You joined ${c.name} for free`); }}>Join for free</Button>
              : <ButtonLink href={`/signin?next=${encodeURIComponent(next)}`}>Sign in to join for free</ButtonLink>}
          </>
        ) : tier ? (
          <>
            <h2 className="max-w-md text-2xl">This is for {post.access.type === "paid" ? "paid members" : accessLabel(post, s.tiers)}</h2>
            <ButtonLink href={upgrade ? "/memberships" : `/c/${c.slug}/join?tier=${tier.id}`}>{upgrade ? "Change your membership" : `Join from ${money(withVat(tier.pricePence))} a month`}</ButtonLink>
          </>
        ) : <h2 className="max-w-md text-2xl">This post isn&apos;t open to new members</h2>}
      </div>
    </div>
  );
}

export function PostMedia({ post }: { post: Post }) {
  const s = useStore();
  const c = s.creators.find((x) => x.id === post.creatorId)!;
  const art = <Print motif={c.motif} seed={post.id} label={`Artwork for ${post.title}`} className="aspect-4/3 w-full rounded-xl" />;
  const href = post.linkUrl ? safeUrl(post.linkUrl) : null;
  if (post.kind === "image") return post.file?.src ? <img src={post.file.src} alt={post.title} className="w-full rounded-xl" /> : art; // eslint-disable-line @next/next/no-img-element
  if (post.kind === "video") return <video controls playsInline preload="metadata" src={post.file?.src} className="aspect-video w-full rounded-xl bg-ink">Your browser can&apos;t play this video.</video>;
  if (post.kind === "audio") return (
    <div className="grid items-center gap-5 rounded-xl bg-wash p-5 sm:grid-cols-[9rem_1fr]">
      <Print motif={c.motif} seed={post.id} className="hidden aspect-square w-full rounded-ctl sm:block" />
      <audio controls preload="metadata" src={post.file?.src} className="w-full">Your browser can&apos;t play this audio.</audio>
    </div>
  );
  if (post.kind === "file" && post.file) return (
    <div className="flex flex-wrap items-center gap-4 rounded-xl bg-wash p-5">
      <FileText size={32} aria-hidden />
      <p className="min-w-0 flex-1"><strong className="block break-all">{post.file.name}</strong><span className="text-soft">{fileSize(post.file.size)}</span></p>
      <Button onClick={() => { download(`${post.file!.name}.txt`, "This is a stand-in. The real file will come from storage once the server is connected.", "text/plain"); say("Downloaded a stand-in file"); }}><Download size={18} />Download</Button>
    </div>
  );
  if (post.kind === "link" && href) return <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="flex items-center gap-3 rounded-xl bg-wash p-5 font-bold break-all text-blue hover:underline"><ExternalLink aria-hidden className="shrink-0" />{href}</a>;
  return null;
}

export function LikeButton({ post }: { post: Post }) {
  const s = useStore();
  const viewer = useViewer();
  const mine = s.likes.some((l) => l.postId === post.id && l.userId === viewer?.id);
  const count = post.baseLikes + s.likes.filter((l) => l.postId === post.id).length;
  if (!viewer) return <span className="flex items-center gap-2"><Heart size={20} aria-hidden />{plural(count, "like")}</span>;
  return <Button look="line" small aria-pressed={mine} onClick={() => actions.toggleLike(post.id)}><Heart size={18} aria-hidden fill={mine ? "var(--color-pink)" : "none"} />{plural(count, "like")}</Button>;
}

const reasons = ["Illegal content", "Hate or harassment", "Someone else's work", "Adult content", "Spam or scam", "Something else"];
export function ReportButton(target: Pick<Report, "targetType" | "targetId" | "targetLabel" | "href">) {
  const viewer = useViewer();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [detail, setDetail] = useState("");
  if (!viewer) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex min-h-10 items-center gap-1.5 text-sm text-soft hover:text-ink hover:underline"><Flag size={15} aria-hidden />Report</button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Report this">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); actions.report({ ...target, reason, detail: detail.trim() }); setOpen(false); setReason(""); setDetail(""); say("Report sent to our staff"); }}>
          <fieldset className="space-y-2"><legend className="mb-2">What&apos;s wrong with it?</legend>
            {reasons.map((r) => <Choice key={r} name="reason" required label={r} checked={reason === r} onChange={() => setReason(r)} />)}
          </fieldset>
          <Field label="Anything else we should know?" hint="Optional. We won't tell them who reported it.">{(p) => <Textarea rows={3} maxLength={1000} value={detail} onChange={(e) => setDetail(e.target.value)} {...p} />}</Field>
          <Button type="submit">Send report</Button>
        </form>
      </Dialog>
    </>
  );
}

function CommentForm({ post, parentId, onDone }: { post: Post; parentId?: string; onDone?: () => void }) {
  const [text, setText] = useState("");
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (!text.trim()) return; actions.comment(post.id, text, parentId); setText(""); onDone?.(); }}>
      <Textarea aria-label={parentId ? "Your reply" : "Your comment"} placeholder={parentId ? "Write a reply" : "Write a comment"} rows={2} maxLength={limits.commentLength} value={text} onChange={(e) => setText(e.target.value)} />
      <Button type="submit" small disabled={!text.trim()}>{parentId ? "Reply" : "Comment"}</Button>
    </form>
  );
}

export function Comments({ post }: { post: Post }) {
  const s = useStore();
  const viewer = useViewer();
  const [replying, setReplying] = useState<string | null>(null);
  const owner = s.creators.find((c) => c.id === post.creatorId)!.userId;
  if (post.comments === "off") return <p className="text-soft">Comments are turned off for this post.</p>;
  const blocked = new Set(s.blocks.filter((b) => b.by === viewer?.id).map((b) => b.userId));
  const list = s.comments.filter((c) => c.postId === post.id && !blocked.has(c.userId));
  const joined = !!viewer && (viewer.id === owner || !!membershipFor(s, post.creatorId) || s.follows.some((f) => f.userId === viewer.id && f.creatorId === post.creatorId));
  const allowed = !!viewer && !s.blocks.some((b) => b.by === owner && b.userId === viewer.id) && (post.comments === "everyone" || joined);
  const row = (c: Comment, child = false) => {
    const u = s.users.find((x) => x.id === c.userId);
    return (
      <li key={c.id} className={cx("flex gap-3", child && "mt-5 ml-6 sm:ml-12")}>
        <Face name={u?.name ?? "?"} size={child ? 32 : 40} />
        <div className="min-w-0 flex-1">
          <p><strong>{u?.name ?? "Deleted account"}</strong>{c.userId === owner && <span className="ml-2 rounded bg-blush px-1.5 text-sm">Creator</span>} <span className="text-sm text-soft">{dateTime(c.at)}</span></p>
          <p className="mt-1 break-words whitespace-pre-wrap">{c.text}</p>
          <div className="flex gap-4">
            {allowed && !child && <button type="button" className="min-h-10 text-sm font-bold text-blue hover:underline" onClick={() => setReplying(replying === c.id ? null : c.id)}>Reply</button>}
            {viewer && (c.userId === viewer.id || owner === viewer.id) && <button type="button" className="min-h-10 text-sm text-soft hover:underline" onClick={() => { actions.deleteComment(c.id); say("Comment deleted"); }}>Delete</button>}
            {viewer && c.userId !== viewer.id && <ReportButton targetType="comment" targetId={c.id} targetLabel={`Comment by ${u?.name ?? "deleted account"}`} href={`/p/${post.id}`} />}
          </div>
          {replying === c.id && <CommentForm post={post} parentId={c.id} onDone={() => setReplying(null)} />}
        </div>
      </li>
    );
  };
  return (
    <section aria-labelledby="comments" className="max-w-2xl">
      <h2 id="comments" className="mb-5 text-2xl">{list.length ? plural(list.length, "comment") : "No comments yet"}</h2>
      {allowed ? <CommentForm post={post} /> : <p className="rounded-ctl bg-wash p-4">{viewer ? "Join this creator to comment. Free members can comment too." : <><Link className="font-bold text-blue underline" href={`/signin?next=/p/${post.id}`}>Sign in</Link> to comment.</>}</p>}
      <ul className="mt-8 space-y-6">{list.filter((c) => !c.parentId).map((c) => <li key={c.id}><ul>{row(c)}{list.filter((r) => r.parentId === c.id).map((r) => row(r, true))}</ul></li>)}</ul>
    </section>
  );
}
