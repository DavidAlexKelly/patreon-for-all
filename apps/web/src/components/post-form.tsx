"use client";

import { Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { limits } from "@app/shared/config";
import { Upload as Sender } from "@/lib/upload";
import { doc } from "@app/shared/doc";
import { fileSize, fullDate, safeUrl } from "@app/shared/format";
import { actions, useStore } from "@/lib/store";
import type { Creator, Post, PostInput, PostKind } from "@app/shared/types";
import { Editor } from "./editor";
import { DocView, kinds } from "./post";
import { AccessPicker } from "./studio";
import { BusyButton, Button, Choice, Dialog, Field, Input, Select, cx, say } from "./ui";

const accept: Partial<Record<PostKind, string>> = { image: "image/*", audio: "audio/*", video: "video/*" };
type Draft = Omit<PostInput, "id"> & { file?: { name: string; size: number } };
/** Dates are entered in the creator's own time zone and stored in UTC. */
const toLocal = (iso: string) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

export function PostForm({ creator, post }: { creator: Creator; post?: Post }) {
  const s = useStore();
  const router = useRouter();
  const tiers = s.tiers.filter((t) => t.creatorId === creator.id && !t.archived);
  const cols = s.collections.filter((c) => c.creatorId === creator.id);
  const [d, setD] = useState<Draft>(() => post ? { creatorId: post.creatorId, title: post.title, kind: post.kind, body: post.body ?? doc(""), access: post.access, status: post.status, date: post.date, collectionId: post.collectionId, comments: post.comments, linkUrl: post.linkUrl, file: post.file } : { creatorId: creator.id, title: "", kind: "text", body: doc(""), access: tiers.length ? { type: "paid" } : { type: "free" }, status: "draft", date: new Date().toISOString(), collectionId: null, comments: "members" });
  const [when, setWhen] = useState<"now" | "later">(post?.status === "scheduled" ? "later" : "now");
  const [at, setAt] = useState(() => toLocal(post?.status === "scheduled" ? post.date : new Date(Date.now() + 86_400_000).toISOString()));
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const [remove, setRemove] = useState(false);
  const [sent, setSent] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const id = useRef(post?.id);
  const sender = useRef<Sender | null>(null);
  // Saves wait for each other, so a slow first save can't create the post twice.
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const save = (p: Draft) => {
    const { file: _file, ...data } = p;
    const next = line.current.catch(() => {}).then(async () => { const r = await actions.savePost({ ...data, title: data.title.trim(), id: id.current }); id.current = r.id; return r.id!; });
    line.current = next;
    return next;
  };
  const live = post?.status === "published";
  const set = (patch: Partial<Draft>) => { setD((x) => ({ ...x, ...patch })); setDirty(true); setError(null); };

  // Drafts save themselves. Live and scheduled posts only change when asked.
  useEffect(() => {
    if (!dirty || (post && post.status !== "draft")) return;
    let stale = false;
    const t = setTimeout(() => {
      if (!d.title.trim() || busy) return;
      save({ ...d, status: "draft" }).then(() => { setSaved(true); if (!stale) setDirty(false); }, (err: Error) => setError(err.message));
    }, 1200);
    return () => { stale = true; clearTimeout(t); };
  }, [d, dirty, post, busy]);
  useEffect(() => () => sender.current?.pause(), []);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const publish = async () => {
    if (sent !== null) return setError("Wait for your file to finish uploading.");
    if (!d.title.trim()) return setError("Give your post a title.");
    if (d.access.type === "tiers" && !d.access.tierIds.length) return setError("Choose at least one tier.");
    if (["image", "audio", "video", "file"].includes(d.kind) && !d.file) return setError(`Add ${d.kind === "image" ? "a picture" : `the ${kinds[d.kind].label.toLowerCase()}`} first.`);
    if (d.kind === "link" && !safeUrl(d.linkUrl ?? "")) return setError("Enter the full web address, such as https://example.com");
    const later = when === "later" && !live;
    if (later && !(new Date(at) > new Date())) return setError("Choose a time in the future.");
    setBusy(true);
    let pid: string;
    try {
      pid = await save({ ...d, status: later ? "scheduled" : "published", date: later ? new Date(at).toISOString() : live ? d.date : new Date().toISOString() });
    } catch (err) {
      setBusy(false);
      return setError(err instanceof Error ? err.message : "That didn't save. Try again.");
    }
    setDirty(false);
    say(live ? "Changes saved" : later ? `Scheduled for ${fullDate(new Date(at))}` : "Published");
    router.push(later ? "/studio/posts" : `/p/${pid}`);
  };

  return (
    <div className="grid gap-10 xl:grid-cols-[1fr_18rem]">
      <div className="min-w-0 space-y-6">
        <Field label="Title">{(p) => <Input maxLength={120} value={d.title} onChange={(e) => set({ title: e.target.value })} {...p} className="font-display text-2xl font-bold" />}</Field>
        <fieldset><legend className="mb-2 font-bold">Type of post</legend><div className="flex flex-wrap gap-2">
          {(Object.keys(kinds) as PostKind[]).map((k) => { const { label, Icon } = kinds[k]; return <button key={k} type="button" aria-pressed={d.kind === k} onClick={() => { if (k !== d.kind) { sender.current?.cancel(); setSent(null); set({ kind: k, file: undefined, fileId: null }); } }} className={cx("flex min-h-11 items-center gap-2 rounded-ctl px-4 font-bold", d.kind === k ? "bg-blue text-white" : "bg-wash text-deep hover:bg-line")}><Icon size={18} aria-hidden />{label}</button>; })}
        </div></fieldset>
        {["image", "audio", "video", "file"].includes(d.kind) && (
          <label className="flex min-h-24 cursor-pointer items-center gap-4 rounded-ctl border-2 border-dashed border-line p-5 hover:border-blue has-focus-visible:border-blue">
            <Upload aria-hidden className="shrink-0 text-blue" /><span className="min-w-0"><strong className="block break-all">{d.file ? d.file.name : "Choose a file"}</strong><span className="text-sm text-soft">{d.file ? `${fileSize(d.file.size)}. Choose another to replace it.` : `Up to ${fileSize(limits.uploadBytes)}`}</span></span>
            <input type="file" className="sr-only" accept={accept[d.kind]} onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              if (f.size > limits.uploadBytes) return setError(`${f.name} is over ${fileSize(limits.uploadBytes)}.`);
              sender.current?.cancel();
              const up = new Sender(f, (n) => setSent(n / f.size));
              sender.current = up;
              setSent(0);
              setError(null);
              up.start().then((r) => { if (r && sender.current === up) { setSent(null); set({ file: { name: f.name, size: f.size }, fileId: r.id }); } }, (err: Error) => { if (sender.current === up) { setSent(null); setError(err.message); } });
              e.target.value = "";
            }} />
          </label>
        )}
        {sent !== null && <div><progress aria-label="Upload progress" max={1} value={sent} className="h-2 w-full" /><p className="text-sm text-soft">Uploading, {Math.round(sent * 100)}%</p></div>}
        {d.kind === "link" && <Field label="Web address">{(p) => <Input type="url" placeholder="https://" value={d.linkUrl ?? ""} onChange={(e) => set({ linkUrl: e.target.value })} {...p} />}</Field>}
        <div><p id="body-label" className="mb-1.5 font-bold">Text</p><Editor labelledBy="body-label" value={d.body} onChange={(body) => set({ body })} /></div>
      </div>
      <div className="space-y-8">
        <AccessPicker value={d.access} onChange={(access) => set({ access })} tiers={tiers} />
        {!live && <fieldset className="space-y-2"><legend className="mb-2 font-bold">When</legend>
          <Choice name="when" label="Straight away" checked={when === "now"} onChange={() => setWhen("now")} /><Choice name="when" label="Later" checked={when === "later"} onChange={() => setWhen("later")} />
          {when === "later" && <Input type="datetime-local" aria-label="Publish date and time" value={at} onChange={(e) => { setAt(e.target.value); setError(null); }} />}</fieldset>}
        <Field label="Collection">{(p) => <Select value={d.collectionId ?? ""} onChange={(e) => set({ collectionId: e.target.value || null })} {...p}><option value="">None</option>{cols.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>
        <Field label="Who can comment">{(p) => <Select value={d.comments} onChange={(e) => set({ comments: e.target.value as Post["comments"] })} {...p}><option value="members">Your members</option><option value="everyone">Anyone signed in who can open it</option><option value="off">Nobody</option></Select>}</Field>
        <div className="space-y-2">
          {error && <p role="alert" className="font-bold text-danger">{error}</p>}
          <Button className="w-full" disabled={busy || sent !== null} onClick={() => void publish()}>{live ? "Save changes" : when === "later" ? "Schedule" : "Publish"}</Button>
          <Button className="w-full" look="line" onClick={() => setPreview(true)}>Preview</Button>
          {(post || saved) && <Button className="w-full" look="quiet" onClick={() => setRemove(true)}>Delete</Button>}
          <p role="status" className="text-center text-sm text-soft">{post && post.status !== "draft" ? (dirty ? "You have unsaved changes" : "") : dirty ? (d.title.trim() ? "Saving draft" : "Add a title to save this draft") : saved ? "Draft saved" : ""}</p>
        </div>
      </div>
      <Dialog open={preview} onClose={() => setPreview(false)} title={d.title || "Untitled"} wide><DocView node={d.body} /></Dialog>
      <Dialog open={remove} onClose={() => setRemove(false)} title="Delete this post?"><p>Its comments and likes go too. This can&apos;t be undone.</p><div className="mt-6 flex gap-3"><BusyButton look="danger" onClick={async () => { setBusy(true); setDirty(false); await line.current.catch(() => {}); if (await actions.deletePosts([id.current!])) { say("Post deleted"); router.push("/studio/posts"); } else setBusy(false); }}>Delete post</BusyButton><Button look="quiet" onClick={() => setRemove(false)}>Keep it</Button></div></Dialog>
    </div>
  );
}
