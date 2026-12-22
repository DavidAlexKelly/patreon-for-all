"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { Studio } from "@/components/studio";
import { BusyButton, Button, Dialog, Empty, Field, Input, Textarea, say, useSubmit } from "@/components/ui";
import { plural } from "@app/shared/format";
import { actions, useStore } from "@/lib/store";
import type { Collection } from "@app/shared/types";

type Draft = Omit<Collection, "id"> & { id?: string };
export function Collections() {
  const s = useStore();
  const [edit, setEdit] = useState<Draft | null>(null);
  const [busy, submit] = useSubmit(async () => { if (edit && (await actions.saveCollection({ ...edit, name: edit.name.trim() }))) { setEdit(null); say("Collection saved"); } });
  return <Studio title="Collections">{(c) => {
    const list = s.collections.filter((x) => x.creatorId === c.id);
    const fresh = () => setEdit({ creatorId: c.id, name: "", description: "" });
    return <>
      <p className="mb-6 max-w-xl text-lg">Group posts into a series or course so new members know where to start.</p>
      {list.length ? <><Button onClick={fresh}><Plus size={18} />New collection</Button><ul className="mt-6 divide-y-2 divide-line border-y-2 border-line">{list.map((x) => <li key={x.id} className="flex flex-wrap items-center gap-3 py-4"><div className="mr-auto"><h2 className="text-xl">{x.name}</h2><p className="text-soft">{x.description}</p><p className="text-sm">{plural(s.posts.filter((p) => p.collectionId === x.id).length, "post")}</p></div><Button small look="quiet" onClick={() => setEdit(x)}>Edit</Button></li>)}</ul></>
        : <Empty title="No collections yet" action={<Button onClick={fresh}>New collection</Button>}>Make one, then add posts to it from your post list.</Empty>}
      <Dialog open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? "Edit collection" : "New collection"}>{edit && <form className="space-y-4" onSubmit={submit}>
        <Field label="Name">{(p) => <Input required maxLength={60} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} {...p} />}</Field>
        <Field label="Description">{(p) => <Textarea rows={2} maxLength={200} value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} {...p} />}</Field>
        <div className="flex gap-3"><Button type="submit" disabled={busy || !edit.name.trim()}>Save collection</Button>{edit.id && <BusyButton look="quiet" onClick={async () => { if (await actions.deleteCollection(edit.id!)) say("Collection deleted. Its posts are still in your list."); setEdit(null); }}>Delete</BusyButton>}</div>
      </form>}</Dialog>
    </>;
  }}</Studio>;
}
