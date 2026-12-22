"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Print } from "@/components/print";
import { Button, Empty, cx, inputClass } from "@/components/ui";
import { withVat } from "@app/shared/billing";
import { money } from "@app/shared/format";
import { useSlice, useStore } from "@/lib/store";
import { notReady } from "@/components/guard";

export function Explore() {
  const s = useStore(), slice = useSlice("explore");
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const cats = [...new Set(s.creators.map((c) => c.category))].sort();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const found = s.creators.filter((c) => (!cat || c.category === cat) && words.every((w) => `${c.name} ${c.person} ${c.tagline} ${c.category}`.toLowerCase().includes(w)));
  const wait = notReady(slice);
  if (wait) return wait;
  return (
    <div className="wrap py-10">
      <h1 className="text-5xl">Explore creators</h1>
      <div className="mt-6 flex flex-col gap-4 md:flex-row md:items-center">
        <div className="relative md:w-96"><Search aria-hidden size={20} className="absolute top-3 left-3 text-soft" /><input type="search" aria-label="Search creators" placeholder="Search by name or subject" value={q} onChange={(e) => setQ(e.target.value)} className={cx(inputClass, "pl-10")} /></div>
        <div role="group" aria-label="Category" className="flex flex-wrap gap-2">
          {["", ...cats].map((c) => <button key={c} type="button" aria-pressed={cat === c} onClick={() => setCat(c)} className={cx("min-h-11 rounded-ctl px-4 font-bold", cat === c ? "bg-blue text-white" : "bg-wash text-deep hover:bg-line")}>{c || "All"}</button>)}
        </div>
      </div>
      <p role="status" className="sr-only">{found.length} creators found</p>
      {found.length ? (
        <ul className="mt-10 grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
          {found.map((c) => {
            const from = Math.min(...s.tiers.filter((t) => t.creatorId === c.id && !t.archived).map((t) => t.pricePence));
            return (
              <li key={c.id}><Link href={`/c/${c.slug}`} className="group block">
                <Print motif={c.motif} seed={c.slug} className="aspect-4/3 w-full rounded-ctl" />
                <h2 className="mt-3 text-2xl group-hover:underline">{c.name}</h2>
                <p className="mt-1">{c.tagline}</p>
                <p className="mt-1 text-soft">{c.category} by {c.person}{Number.isFinite(from) && `, from ${money(withVat(from))} a month`}</p>
              </Link></li>
            );
          })}
        </ul>
      ) : <div className="mt-10"><Empty title="No creators match that" action={<Button look="line" onClick={() => { setQ(""); setCat(""); }}>Clear search</Button>}>Try a shorter word or another category.</Empty></div>}
    </div>
  );
}
