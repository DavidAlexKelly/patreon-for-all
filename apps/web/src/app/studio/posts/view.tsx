"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { AccessSelect, Studio } from "@/components/studio";
import { BusyButton, Button, ButtonLink, Dialog, Empty, Input, Select, Tag, say } from "@/components/ui";
import { accessLabel } from "@app/shared/access";
import { plural, shortDate } from "@app/shared/format";
import { actions, useStore } from "@/lib/store";

export function Library() {
  const s = useStore();
  const [q, setQ] = useState(""), [status, setStatus] = useState(""), [picked, setPicked] = useState<string[]>([]), [remove, setRemove] = useState(false);
  return <Studio title="Posts" action={<><ButtonLink look="line" href="/studio/upload">Bulk upload</ButtonLink><ButtonLink href="/studio/posts/new"><Plus size={18} />New post</ButtonLink></>}>{(c) => {
    const tiers = s.tiers.filter((t) => t.creatorId === c.id && !t.archived), cols = s.collections.filter((x) => x.creatorId === c.id);
    const all = s.posts.filter((p) => p.creatorId === c.id);
    const list = all.filter((p) => (!status || p.status === status) && p.title.toLowerCase().includes(q.toLowerCase())).sort((a, b) => b.date.localeCompare(a.date));
    const chosen = picked.filter((id) => list.some((p) => p.id === id));
    const bulk = async (patch: Parameters<typeof actions.updatePosts>[1]) => { if (await actions.updatePosts(chosen, patch)) say(`${plural(chosen.length, "post")} updated`); };
    if (!all.length) return <Empty title="Publish your first post" action={<ButtonLink href="/studio/posts/new">Write a post</ButtonLink>}>Start with something public, so people can see what you make.</Empty>;
    return (
      <>
        <div className="flex flex-wrap gap-3"><Input type="search" aria-label="Search posts" placeholder="Search titles" className="max-w-64" value={q} onChange={(e) => setQ(e.target.value)} /><Select aria-label="Status" className="max-w-44" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Every status</option><option value="published">Published</option><option value="scheduled">Scheduled</option><option value="draft">Drafts</option></Select></div>
        {chosen.length > 0 && <div role="region" aria-label="Change selected posts" className="mt-4 flex flex-wrap items-center gap-3 rounded-ctl bg-butter p-3"><strong>{plural(chosen.length, "post")} selected</strong>
          <div className="w-52"><AccessSelect label="Change who can open them" blank="Change access" value={null} tiers={tiers} onChange={(access) => void bulk({ access })} /></div>
          <Select aria-label="Move to collection" className="max-w-52" value="" onChange={(e) => void bulk({ collectionId: e.target.value === "none" ? null : e.target.value })}><option value="" disabled>Move to collection</option><option value="none">No collection</option>{cols.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
          <Button small look="danger" onClick={() => setRemove(true)}>Delete</Button></div>}
        <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[40rem] text-left">
          <thead><tr className="border-b-2 border-line"><th scope="col" className="w-11"><label className="grid size-11 place-items-center"><input type="checkbox" className="size-5 accent-blue" aria-label="Select all" checked={!!list.length && chosen.length === list.length} onChange={(e) => setPicked(e.target.checked ? list.map((p) => p.id) : [])} /></label></th><th scope="col">Title</th><th scope="col">Who can open it</th><th scope="col">Collection</th><th scope="col">Date</th></tr></thead>
          <tbody>{list.map((p) => <tr key={p.id} className="border-b-2 border-line"><td><label className="grid size-11 place-items-center"><input type="checkbox" className="size-5 accent-blue" aria-label={`Select ${p.title}`} checked={picked.includes(p.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, p.id] : picked.filter((x) => x !== p.id))} /></label></td>
            <td className="py-3 pr-4"><Link href={`/studio/posts/${p.id}`} className="font-bold hover:underline">{p.title}</Link> {p.status !== "published" && <Tag tone="yellow">{p.status === "draft" ? "Draft" : "Scheduled"}</Tag>}</td><td className="pr-4">{accessLabel(p, s.tiers)}</td><td className="pr-4">{cols.find((x) => x.id === p.collectionId)?.name ?? ""}</td><td className="whitespace-nowrap">{shortDate(p.date)}</td></tr>)}</tbody>
        </table></div>
        {!list.length && <p className="py-8 text-center text-soft">No posts match that search.</p>}
        <Dialog open={remove} onClose={() => setRemove(false)} title={`Delete ${plural(chosen.length, "post")}?`}><p>Their comments and likes go too. This can&apos;t be undone.</p><div className="mt-6 flex gap-3"><BusyButton look="danger" onClick={async () => { if (await actions.deletePosts(chosen)) { setPicked([]); say("Posts deleted"); } setRemove(false); }}>Delete posts</BusyButton><Button look="quiet" onClick={() => setRemove(false)}>Keep them</Button></div></Dialog>
      </>
    );
  }}</Studio>;
}
