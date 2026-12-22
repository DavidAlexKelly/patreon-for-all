"use client";

import { Upload } from "lucide-react";
import { useState } from "react";
import { Studio } from "@/components/studio";
import { BusyButton, Button, ButtonLink, say } from "@/components/ui";
import { csvObjects } from "@/lib/csv";
import { plural } from "@app/shared/format";
import { actions } from "@/lib/store";

type Row = { name: string; email: string };
export function Import() {
  const [rows, setRows] = useState<Row[]>([]), [error, setError] = useState<string | null>(null), [bad, setBad] = useState(0);
  const read = async (f: File) => {
    const all = csvObjects(await f.text());
    const people = all.map((r) => ({ name: r.name || r["full name"] || r.email || "", email: r.email ?? "" }));
    const good = people.filter((r) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email));
    setBad(people.length - good.length);
    setRows(good);
    setError(good.length ? null : "We couldn't find any email addresses. The file needs columns called Name and Email.");
  };
  return <Studio title="Move from Patreon">{(c) => (
    <ol className="max-w-2xl list-none space-y-12">
      <li><h2 className="text-2xl">1. Bring your member list</h2><p className="mt-2">In Patreon, download your members as a CSV from Relationship manager. Then add it here.</p>
        <label className="mt-4 flex min-h-20 cursor-pointer items-center gap-4 rounded-ctl border-2 border-dashed border-line p-5 hover:border-blue has-focus-visible:border-blue"><Upload aria-hidden className="text-blue" /><strong>Choose your CSV file</strong><input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); e.target.value = ""; }} /></label>
        {error && <p role="alert" className="mt-3 font-bold text-danger">{error}</p>}
        {rows.length > 0 && <div className="mt-4 rounded-ctl bg-wash p-5"><p><strong>{plural(rows.length, "person", "people")} found.</strong>{bad > 0 && ` ${plural(bad, "row")} skipped because the email looks wrong.`}</p><ul className="my-3 text-sm">{rows.slice(0, 5).map((r, i) => <li key={i}>{r.name}, {r.email}</li>)}{rows.length > 5 && <li>and {rows.length - 5} more</li>}</ul><BusyButton onClick={async () => { if (await actions.importMembers(rows)) { say(`${plural(rows.length, "person", "people")} added to your list`); setRows([]); } }}>Add to my list</BusyButton></div>}
        <p className="mt-4 rounded-ctl bg-butter p-4"><strong>Payments don&apos;t move across.</strong> Card details stay with Patreon, so paying members need to join you again here. They show as invited until they join. We don&apos;t email them, so tell them yourself.</p></li>
      <li><h2 className="text-2xl">2. Bring your posts</h2><p className="mt-2 mb-4">Upload your files together, then fill in titles and dates from a CSV.</p><ButtonLink href="/studio/upload">Open bulk upload</ButtonLink></li>
      <li><h2 className="text-2xl">3. Tell your members</h2><p className="mt-2">Keep both pages open for a while. Post your new address on Patreon and explain why you&apos;re moving.</p><Button className="mt-4" look="line" onClick={() => { navigator.clipboard?.writeText(`${location.origin}/c/${c.slug}`).then(() => say("Address copied"), () => say("Copying was blocked by your browser")); }}>Copy your page address</Button></li>
    </ol>
  )}</Studio>;
}
