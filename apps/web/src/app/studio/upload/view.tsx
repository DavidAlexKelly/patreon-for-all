"use client";

import { FileSpreadsheet, Pause, Play, Trash2, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AccessSelect, Studio } from "@/components/studio";
import { BusyButton, Button, IconButton, Input, Select, cx, say } from "@/components/ui";
import { limits } from "@app/shared/config";
import { csvObjects, download, toCsv } from "@/lib/csv";
import { doc } from "@app/shared/doc";
import { fileSize, plural } from "@app/shared/format";
import { actions, call, useStore } from "@/lib/store";
import { accessFrom } from "@/lib/access-code";
import { Upload as Sender } from "@/lib/upload";
import type { Access, Creator, PostInput, PostKind } from "@app/shared/types";

interface Item { id: string; fileId?: string; name: string; size: number; kind: PostKind; sent: number; state: "waiting" | "sending" | "paused" | "done" | "failed" | "stuck"; title: string; access: Access; collectionId: string; date: string; note?: string }
const titleFrom = (n: string) => { const t = n.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim(); return t.charAt(0).toUpperCase() + t.slice(1); };
const AT_ONCE = 3;

export function BulkUpload() { return <Studio title="Bulk upload">{(c) => <Queue creator={c} />}</Studio>; }

function Queue({ creator }: { creator: Creator }) {
  const s = useStore();
  const router = useRouter();
  const tiers = s.tiers.filter((t) => t.creatorId === creator.id && !t.archived), cols = s.collections.filter((x) => x.creatorId === creator.id);
  const [items, setItems] = useState<Item[]>([]);
  const [over, setOver] = useState(false);
  const [offline, setOffline] = useState(false);
  const [csvNote, setCsvNote] = useState<string | null>(null);
  const patch = (id: string, p: Partial<Item>) => setItems((l) => l.map((i) => (i.id === id ? { ...i, ...p } : i)));
  const sending = items.some((i) => i.state === "sending" || i.state === "waiting");
  const senders = useRef(new Map<string, Sender>());
  const good = items.filter((i) => i.state !== "failed"), done = good.filter((i) => i.state === "done");

  const running = useRef(new Set<string>());
  // Keeps a few files moving at once. Each one sends its own parts and can pick up where it stopped.
  useEffect(() => {
    const free = AT_ONCE - items.filter((i) => i.state === "sending").length;
    const next = items.filter((i) => i.state === "waiting" && !running.current.has(i.id)).slice(0, Math.max(0, free));
    if (!next.length) return;
    for (const i of next) {
      running.current.add(i.id);
      senders.current.get(i.id)?.start().finally(() => running.current.delete(i.id)).then(
        (r) => { if (r) patch(i.id, { state: "done", fileId: r.id, kind: r.kind }); },
        (err: Error) => patch(i.id, { state: "stuck", note: err.message }),
      );
    }
    const ids = new Set(next.map((i) => i.id));
    setItems((l) => l.map((i) => (ids.has(i.id) ? { ...i, state: "sending" } : i)));
  }, [items]);
  useEffect(() => { const all = senders.current; return () => all.forEach((x) => x.pause()); }, []);
  const pause = (i: Item) => { if (i.state === "sending" || i.state === "waiting") { senders.current.get(i.id)?.pause(); running.current.delete(i.id); patch(i.id, { state: "paused" }); } else if (i.state === "paused" || i.state === "stuck") patch(i.id, { state: "waiting", note: undefined }); };
  useEffect(() => {
    const off = () => setOffline(true), on = () => setOffline(false);
    window.addEventListener("offline", off); window.addEventListener("online", on);
    return () => { window.removeEventListener("offline", off); window.removeEventListener("online", on); };
  }, []);
  useEffect(() => {
    if (!items.length) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [items.length]);

  const add = (files: FileList | File[]) => { const l = items, fresh = [...files].map((f): Item => {
    const problem = f.size > limits.uploadBytes ? `Over ${fileSize(limits.uploadBytes)}` : f.size === 0 ? "This file is empty" : l.some((i) => i.name === f.name && i.size === f.size) ? "Already in the list" : undefined;
    const id = crypto.randomUUID();
    if (!problem) senders.current.set(id, new Sender(f, (sent) => patch(id, { sent })));
    return { id, name: f.name, size: f.size, kind: "file", sent: 0, state: problem ? "failed" : "waiting", note: problem, title: titleFrom(f.name), access: tiers.length ? { type: "paid" } : { type: "free" }, collectionId: "", date: "" };
  }); setItems((now) => [...now, ...fresh]); };
  const drop = (i: Item) => { senders.current.get(i.id)?.cancel(); senders.current.delete(i.id); if (i.fileId) void call("DELETE", `uploads/${i.fileId}`).catch(() => {}); setItems((l) => l.filter((x) => x.id !== i.id)); };

  const readCsv = async (f: File) => {
    const rows = csvObjects(await f.text());
    const byName = new Map(rows.filter((r) => r.file).map((r) => [r.file.toLowerCase(), r]));
    const hit = items.filter((i) => byName.has(i.name.toLowerCase())).length;
    // Works on the list as it is now, because uploads may have finished while the file was being read.
    setItems((now) => now.map((i) => {
      const r = byName.get(i.name.toLowerCase());
      if (!r) return i;
      const tier = tiers.find((t) => t.name.toLowerCase() === r.access?.toLowerCase());
      const word = r.access?.toLowerCase() ?? "";
      return {
        ...i, title: r.title || i.title, date: /^\d{4}-\d{2}-\d{2}$/.test(r.date ?? "") ? r.date : i.date,
        access: tier ? accessFrom(`tier:${tier.id}`) : ["public", "free", "paid"].includes(word) ? accessFrom(word) : i.access,
        collectionId: cols.find((x) => x.name.toLowerCase() === r.collection?.toLowerCase())?.id ?? i.collectionId,
      };
    }));
    setCsvNote(hit ? `Filled in ${plural(hit, "file")} from ${f.name}.` : `Nothing in ${f.name} matched. It needs a "file" column with the exact file names.`);
  };
  const spread = (days: number) => { const start = Date.now() + 86_400_000; let n = 0; setItems((l) => l.map((i) => (i.state === "failed" ? i : { ...i, date: new Date(start + n++ * days * 86_400_000).toISOString().slice(0, 10) }))); };

  const publish = async (draft: boolean) => {
    const now = new Date().toISOString();
    const posts = good.map((i): Omit<PostInput, "id"> => {
      const date = i.date ? new Date(`${i.date}T09:00:00`).toISOString() : now;
      return { creatorId: creator.id, title: i.title.trim() || titleFrom(i.name), kind: i.kind, body: doc(""), access: i.access, status: draft ? "draft" as const : date > now ? "scheduled" as const : "published" as const, date, collectionId: i.collectionId || null, comments: "members" as const, fileId: i.fileId };
    });
    for (let n = 0; n < posts.length; n += limits.bulkPosts) if (!(await actions.publishMany(posts.slice(n, n + limits.bulkPosts)))) return;
    setItems([]);
    senders.current.clear();
    say(draft ? `${plural(good.length, "draft")} saved` : `${plural(good.length, "post")} published or scheduled`);
    router.push("/studio/posts");
  };
  const ready = good.length > 0 && done.length === good.length;

  return (
    <>
      <label onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}
        className={cx("flex cursor-pointer flex-col items-center rounded-xl border-2 border-dashed p-10 text-center has-focus-visible:border-blue", over ? "border-blue bg-wash" : "border-line hover:border-blue")}>
        <Upload aria-hidden size={36} className="text-blue" /><strong className="mt-3 font-display text-2xl">Drop files here, or choose them</strong><span className="mt-1 text-soft">Pictures, audio, video or any other file. Each one becomes a post.</span>
        <input type="file" multiple className="sr-only" onChange={(e) => { if (e.target.files) add(e.target.files); e.target.value = ""; }} />
      </label>
      {offline && <p role="alert" className="mt-4 rounded-ctl bg-butter p-4"><strong>You&apos;re offline.</strong> Uploads will carry on from where they stopped when you reconnect.</p>}
      {items.length > 0 && <>
        <div className="mt-8 flex flex-wrap items-center gap-2">
          <p role="status" className="mr-auto font-bold">{done.length} of {plural(good.length, "file")} uploaded</p>
          <Button small look="quiet" onClick={() => items.filter((i) => (sending ? i.state === "sending" || i.state === "waiting" : i.state === "paused" || i.state === "stuck")).forEach(pause)} disabled={ready}>{sending ? <><Pause size={16} />Pause all</> : <><Play size={16} />Resume all</>}</Button>
          <Button small look="quiet" onClick={() => download("titles.csv", toCsv([["file", "title", "access", "collection", "date"], ...good.map((i) => [i.name, i.title, i.access.type, "", i.date])]))}><FileSpreadsheet size={16} />Download as CSV</Button>
          <label className="inline-flex min-h-10 items-center gap-2 rounded-ctl px-3 text-sm font-bold text-blue hover:bg-wash has-focus-visible:outline-3"><FileSpreadsheet size={16} aria-hidden />Fill in from CSV<input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void readCsv(f); e.target.value = ""; }} /></label>
        </div>
        {csvNote && <p role="status" className="mt-2 rounded-ctl bg-wash p-3">{csvNote}</p>}
        <div className="mt-3 grid gap-3 rounded-ctl bg-butter p-3 sm:grid-cols-[auto_1fr_1fr_1fr] sm:items-center"><strong>Set for all</strong>
          <AccessSelect label="Who can open all of them" blank="Who can open it" value={null} tiers={tiers} onChange={(access) => setItems((l) => l.map((i) => ({ ...i, access })))} />
          <Select aria-label="Collection for all" value="" onChange={(e) => setItems((l) => l.map((i) => ({ ...i, collectionId: e.target.value === "none" ? "" : e.target.value })))}><option value="" disabled>Collection</option><option value="none">No collection</option>{cols.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
          <Select aria-label="Dates for all" value="" onChange={(e) => (e.target.value === "0" ? setItems((l) => l.map((i) => ({ ...i, date: "" }))) : spread(+e.target.value))}><option value="" disabled>Publish dates</option><option value="0">All straight away</option><option value="1">One a day, from tomorrow</option><option value="7">One a week, from tomorrow</option></Select>
        </div>
        <ul className="mt-2 divide-y-2 divide-line">{items.map((i) => (
          <li key={i.id} className="py-4">
            <div className="flex items-center gap-2">
              <p className="min-w-0 flex-1 truncate text-sm">{i.name} <span className="text-soft">{fileSize(i.size)}</span></p>
              <span className={cx("text-sm", (i.state === "failed" || i.state === "stuck") && "font-bold text-danger")}>{i.state === "failed" || i.state === "stuck" ? i.note : i.state === "done" ? "Uploaded" : `${i.state === "paused" ? "Paused at " : ""}${Math.round((i.sent / i.size) * 100)}%`}</span>
              {i.state !== "done" && i.state !== "failed" && <IconButton label={i.state === "sending" || i.state === "waiting" ? `Pause ${i.name}` : `${i.state === "stuck" ? "Try again:" : "Resume"} ${i.name}`} onClick={() => pause(i)}>{i.state === "sending" || i.state === "waiting" ? <Pause size={18} /> : <Play size={18} />}</IconButton>}
              <IconButton label={`Remove ${i.name}`} onClick={() => drop(i)}><Trash2 size={18} /></IconButton>
            </div>
            {i.state !== "failed" && <>
              {i.state !== "done" && <progress aria-label={`Upload of ${i.name}`} max={i.size} value={i.sent} className="mb-2 h-2 w-full accent-blue" />}
              <div className="grid gap-2 md:grid-cols-[2fr_1.2fr_1.2fr_9.5rem]"><Input aria-label={`Title for ${i.name}`} maxLength={120} value={i.title} onChange={(e) => patch(i.id, { title: e.target.value })} /><AccessSelect label={`Who can open ${i.name}`} value={i.access} tiers={tiers} onChange={(access) => patch(i.id, { access })} />
                <Select aria-label={`Collection for ${i.name}`} value={i.collectionId} onChange={(e) => patch(i.id, { collectionId: e.target.value })}><option value="">No collection</option>{cols.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select><Input type="date" aria-label={`Publish date for ${i.name}`} value={i.date} onChange={(e) => patch(i.id, { date: e.target.value })} /></div>
            </>}
          </li>
        ))}</ul>
        <div className="sticky bottom-15 -mx-2 mt-4 flex flex-wrap items-center gap-3 border-t-2 border-line bg-white p-3 md:bottom-0"><BusyButton disabled={!ready} onClick={() => publish(false)}>Publish {plural(good.length, "post")}</BusyButton><BusyButton look="line" disabled={!ready} onClick={() => publish(true)}>Save as drafts</BusyButton><p className="text-sm text-soft">{ready ? "Posts with a future date go out at 9am that day." : "You can publish when every file has uploaded."}</p></div>
      </>}
    </>
  );
}
