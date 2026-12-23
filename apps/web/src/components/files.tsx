"use client";

import { FileText, Paperclip, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { commissionRules } from "@app/shared/config";
import { fileSize } from "@app/shared/format";
import type { OrderEvent } from "@app/shared/types";
import { Upload } from "@/lib/upload";
import { IconButton, buttonClass, cx } from "./ui";

interface Item { key: string; name: string; size: number; sent: number; id?: string; error?: string }
/** Keeps track of files being attached. They upload straight away, so sending is quick. */
export function useFiles() {
  const [items, setItems] = useState<Item[]>([]), senders = useRef(new Map<string, Upload>());
  const patch = (key: string, p: Partial<Item>) => setItems((l) => l.map((i) => (i.key === key ? { ...i, ...p } : i)));
  useEffect(() => { const all = senders.current; return () => all.forEach((u) => u.pause()); }, []);
  const add = (files: File[]) => {
    for (const f of files.slice(0, Math.max(0, commissionRules.files - items.length))) {
      const key = crypto.randomUUID(), bad = f.size > commissionRules.fileBytes ? `Over ${fileSize(commissionRules.fileBytes)}` : f.size === 0 ? "This file is empty" : undefined;
      setItems((l) => [...l, { key, name: f.name, size: f.size, sent: 0, error: bad }]);
      if (bad) continue;
      const u = new Upload(f, (sent) => patch(key, { sent }), true);
      senders.current.set(key, u);
      u.start().then((r) => { if (r) patch(key, { id: r.id, sent: f.size }); }, (err: Error) => patch(key, { error: err.message }));
    }
  };
  const remove = (key: string) => { senders.current.get(key)?.cancel(); senders.current.delete(key); setItems((l) => l.filter((i) => i.key !== key)); };
  /** Empties the list after sending, without deleting what was sent. */
  const clear = () => { senders.current.clear(); setItems([]); };
  return { items, add, remove, clear, ids: items.flatMap((i) => i.id ?? []), busy: items.some((i) => !i.id && !i.error), failed: items.some((i) => i.error) };
}

export function FilePicker({ files, label = "Add files" }: { files: ReturnType<typeof useFiles>; label?: string }) {
  return (
    <div>
      {files.items.length > 0 && <ul className="mb-3 divide-y-2 divide-line border-y-2 border-line">{files.items.map((i) => (
        <li key={i.key} className="flex items-center gap-3 py-2">
          <span className="min-w-0 flex-1"><span className="block truncate font-bold">{i.name}</span>
            {i.error ? <span role="alert" className="text-sm font-bold text-danger">{i.error}</span> : i.id ? <span className="text-sm text-soft">{fileSize(i.size)}, ready</span> : <progress aria-label={`Uploading ${i.name}`} className="mt-1 h-2 w-full" max={i.size} value={i.sent} />}</span>
          <IconButton label={`Remove ${i.name}`} onClick={() => files.remove(i.key)}><X size={18} /></IconButton>
        </li>
      ))}</ul>}
      {files.items.length < commissionRules.files && <label className={cx(buttonClass("line", true), "cursor-pointer has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-blue")}><Paperclip size={16} aria-hidden />{label}
        <input type="file" multiple className="sr-only" onChange={(e) => { files.add([...(e.target.files ?? [])]); e.target.value = ""; }} /></label>}
    </div>
  );
}

export function SentFiles({ files }: { files: OrderEvent["files"] }) {
  if (!files.length) return null;
  return (
    <ul className="mt-3 flex flex-wrap gap-3">{files.map((f) => (
      <li key={f.id} className="min-w-0"><a href={`/api/order-files/${f.id}`} target="_blank" rel="noopener" className="block max-w-64 rounded-ctl border-2 border-line bg-white p-2 text-ink hover:border-blue">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {f.image ? <img src={`/api/order-files/${f.id}`} alt="" loading="lazy" className="mb-2 max-h-56 w-full rounded object-contain" /> : <FileText aria-hidden className="mb-1 text-blue" />}
        <span className="block truncate font-bold">{f.name}</span><span className="text-sm text-soft">{fileSize(f.size)}</span>
      </a></li>
    ))}</ul>
  );
}
