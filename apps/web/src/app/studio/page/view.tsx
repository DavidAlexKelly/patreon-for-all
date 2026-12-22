"use client";

import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Print } from "@/components/print";
import { Studio } from "@/components/studio";
import { Button, ButtonLink, Field, IconButton, Input, Select, Textarea, cx, say, useSubmit } from "@/components/ui";
import { safeUrl } from "@app/shared/format";
import { actions } from "@/lib/store";
import type { Creator, Motif } from "@app/shared/types";

export const categories = ["Comics", "Craft", "Games", "Growing", "Illustration", "Music", "Podcasts", "Teaching", "Video", "Writing"];
const motifs: Record<Motif, string> = { bird: "Bird", pot: "Pot", bus: "Bus", chair: "Chair", root: "Vegetable", note: "Music" };
export function EditPage() { return <Studio title="Your page">{(c) => <Form key={c.id} c={c} />}</Studio>; }

function Form({ c }: { c: Creator }) {
  const [d, setD] = useState(c);
  const [error, setError] = useState<string | null>(null);
  const set = (p: Partial<Creator>) => setD((x) => ({ ...x, ...p }));
  const [busy, submit] = useSubmit(async () => {
    const links = d.links.filter((l) => l.label.trim() || l.url.trim());
    if (links.some((l) => !l.label.trim() || !safeUrl(l.url))) return setError("Each link needs a name and a full web address, such as https://example.com");
    setError(null);
    if (await actions.updateCreator({ name: d.name.trim(), tagline: d.tagline.trim(), about: d.about.trim(), category: d.category, motif: d.motif, links })) { set({ links }); say("Page saved"); }
  });
  return (
    <form className="max-w-2xl space-y-6" onSubmit={submit}>
      <Field label="Page name">{(p) => <Input required maxLength={50} value={d.name} onChange={(e) => set({ name: e.target.value })} {...p} />}</Field>
      <Field label="What you make, in one line">{(p) => <Input required maxLength={90} value={d.tagline} onChange={(e) => set({ tagline: e.target.value })} {...p} />}</Field>
      <Field label="Category">{(p) => <Select className="max-w-60" value={d.category} onChange={(e) => set({ category: e.target.value })} {...p}>{categories.map((x) => <option key={x}>{x}</option>)}</Select>}</Field>
      <Field label="About" hint="Leave a blank line between paragraphs.">{(p) => <Textarea rows={7} maxLength={3000} value={d.about} onChange={(e) => set({ about: e.target.value })} {...p} />}</Field>
      <fieldset><legend className="mb-1 font-bold">Artwork</legend><p className="mb-3 text-sm text-soft">A stand-in until picture uploads are connected.</p><div className="grid grid-cols-3 gap-3 sm:grid-cols-6">{(Object.keys(motifs) as Motif[]).map((m) => <button key={m} type="button" aria-pressed={d.motif === m} aria-label={motifs[m]} onClick={() => set({ motif: m })} className={cx("overflow-hidden rounded-ctl border-4", d.motif === m ? "border-blue" : "border-transparent hover:border-line")}><Print motif={m} seed={c.slug} className="aspect-square w-full" /></button>)}</div></fieldset>
      <fieldset className="space-y-3"><legend className="mb-2 font-bold">Links</legend>
        {d.links.map((l, i) => { const change = (p: Partial<typeof l>) => set({ links: d.links.map((x, j) => (j === i ? { ...x, ...p } : x)) }); return <div key={i} className="grid grid-cols-[1fr_2fr_auto] gap-2"><Input aria-label={`Link ${i + 1} name`} placeholder="Name" value={l.label} onChange={(e) => change({ label: e.target.value })} /><Input aria-label={`Link ${i + 1} address`} placeholder="https://" value={l.url} onChange={(e) => change({ url: e.target.value })} /><IconButton label={`Remove link ${i + 1}`} onClick={() => set({ links: d.links.filter((_, j) => j !== i) })}><Trash2 size={18} /></IconButton></div>; })}
        <Button small look="quiet" onClick={() => set({ links: [...d.links, { label: "", url: "" }] })}><Plus size={16} />Add a link</Button>{error && <p role="alert" className="font-bold text-danger">{error}</p>}
      </fieldset>
      <div className="flex gap-3"><Button type="submit" disabled={busy}>Save page</Button><ButtonLink look="line" href={`/c/${c.slug}`}>View page</ButtonLink></div>
    </form>
  );
}
