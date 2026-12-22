"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { SignedIn } from "@/components/guard";
import { Button, ButtonLink, Empty, Field, Input, Select, useSubmit } from "@/components/ui";
import { slugify } from "@app/shared/format";
import { actions } from "@/lib/store";
import { categories } from "../page/view";

export function Start() {
  const router = useRouter();
  const [name, setName] = useState(""), [cat, setCat] = useState(categories[0]), [line, setLine] = useState("");
  const [busy, submit] = useSubmit(async () => { if (await actions.becomeCreator(name.trim(), cat, line.trim())) router.push("/studio"); });
  return <SignedIn>{(v) => v.creatorId ? <div className="wrap py-16"><Empty title="You already have a creator page" action={<ButtonLink href="/studio">Go to your studio</ButtonLink>} /></div> : (
    <form className="wrap max-w-xl space-y-6 py-12" onSubmit={submit}>
      <h1 className="text-5xl">Become a creator</h1><p className="text-xl">Three answers and you have a page. You can change all of this later.</p>
      <Field label="What's your page called?" hint={name.trim() ? `Your address will end in /c/${slugify(name) || "creator"}` : "Your own name is fine."}>{(p) => <Input required maxLength={50} value={name} onChange={(e) => setName(e.target.value)} {...p} />}</Field>
      <Field label="What do you make, in one line?">{(p) => <Input required maxLength={90} value={line} onChange={(e) => setLine(e.target.value)} {...p} />}</Field>
      <Field label="Which category fits best?">{(p) => <Select value={cat} onChange={(e) => setCat(e.target.value)} {...p}>{categories.map((x) => <option key={x}>{x}</option>)}</Select>}</Field>
      <Button type="submit" disabled={busy || !name.trim() || !line.trim()}>Create my page</Button>
    </form>
  )}</SignedIn>;
}
