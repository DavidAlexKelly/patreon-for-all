"use client";

import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import { useState } from "react";
import { SplitBar } from "@/components/split";
import { Studio } from "@/components/studio";
import { Button, Dialog, Empty, Field, IconButton, Input, Textarea, say } from "@/components/ui";
import { pricing } from "@/config";
import { splitCharge, withVat } from "@/lib/billing";
import { money, moneyExact, plural } from "@/lib/format";
import { actions, useStore } from "@/lib/store";
import { membersOf } from "@/lib/studio";
import type { Tier } from "@/lib/types";

type Draft = { id?: string; creatorId: string; name: string; price: string; description: string; benefits: string; discordRole: string };
const open = (t: Tier): Draft => ({ ...t, price: String(t.pricePence / 100), benefits: t.benefits.join("\n"), discordRole: t.discordRole ?? "" });

export function Tiers() {
  const s = useStore();
  const [d, setD] = useState<Draft | null>(null);
  const pence = d ? Math.round(Number(d.price) * 100) : 0;
  const valid = pence >= pricing.minTierPence && pence <= pricing.maxTierPence;
  return <Studio title="Tiers">{(c) => {
    const all = s.tiers.filter((t) => t.creatorId === c.id), live = all.filter((t) => !t.archived), old = all.filter((t) => t.archived);
    const people = membersOf(s, c.id);
    const fresh = () => setD({ creatorId: c.id, name: "", price: "5", description: "", benefits: "", discordRole: "" });
    return <>
      {live.length ? <Button onClick={fresh}><Plus size={18} />New tier</Button> : <Empty title="Add your first tier" action={<Button onClick={fresh}>New tier</Button>}>A tier is a price and what people get for it. One is enough to start.</Empty>}
      {live.length > 0 && <ul className="mt-6 divide-y-2 divide-line border-y-2 border-line">{live.map((t, i) => <li key={t.id} className="grid gap-x-8 gap-y-4 py-6 md:grid-cols-[1fr_18rem]">
        <div><h2 className="text-2xl">{t.name}</h2><p className="mt-1"><strong>{money(t.pricePence)}</strong> to you before costs. Fans pay {money(withVat(t.pricePence))} with VAT.</p><p className="mt-2 text-soft">{t.description}</p><ul className="mt-2 list-disc pl-5">{t.benefits.map((b) => <li key={b}>{b}</li>)}</ul><p className="mt-2 text-sm">{plural(people.filter((m) => m.tierId === t.id).length, "member")}{t.discordRole && `. Discord role: ${t.discordRole}`}</p></div>
        <div className="space-y-3"><SplitBar split={splitCharge(t.pricePence)} creatorLabel="You" /><div className="flex gap-1"><IconButton label={`Move ${t.name} up`} disabled={i === 0} onClick={() => actions.moveTier(t.id, -1)}><ArrowUp size={18} /></IconButton><IconButton label={`Move ${t.name} down`} disabled={i === live.length - 1} onClick={() => actions.moveTier(t.id, 1)}><ArrowDown size={18} /></IconButton><Button small look="quiet" onClick={() => setD(open(t))}>Edit</Button><Button small look="quiet" onClick={() => { actions.saveTier({ ...t, archived: true }); say(`${t.name} is closed to new members`); }}>Close</Button></div></div>
      </li>)}</ul>}
      {old.length > 0 && <section className="mt-10"><h2 className="text-xl">Closed to new members</h2><p className="text-soft">People already on these tiers keep them.</p><ul className="mt-2">{old.map((t) => <li key={t.id} className="flex items-center gap-3"><span className="mr-auto">{t.name}, {money(t.pricePence)}</span><Button small look="quiet" onClick={() => { actions.saveTier({ ...t, archived: false }); say(`${t.name} is open again`); }}>Reopen</Button></li>)}</ul></section>}
      <Dialog open={!!d} onClose={() => setD(null)} title={d?.id ? "Edit tier" : "New tier"} wide>{d && <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); if (!valid) return; actions.saveTier({ id: d.id, creatorId: d.creatorId, name: d.name.trim(), pricePence: pence, description: d.description.trim(), benefits: d.benefits.split("\n").map((b) => b.trim()).filter(Boolean), discordRole: d.discordRole.trim() || undefined }); setD(null); say("Tier saved"); }}>
        <Field label="Name">{(p) => <Input required maxLength={40} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} {...p} />}</Field>
        <Field label="Your price a month, in pounds" hint={d.id ? "A new price applies to new members only. Existing members keep paying what they agreed to." : `VAT is added on top. The lowest price is ${money(pricing.minTierPence)}.`} error={d.price && !valid ? `Enter an amount from ${money(pricing.minTierPence)} to ${money(pricing.maxTierPence)}.` : null}>{(p) => <Input type="number" inputMode="decimal" step="0.01" min={pricing.minTierPence / 100} max={pricing.maxTierPence / 100} required className="max-w-40" value={d.price} onChange={(e) => setD({ ...d, price: e.target.value })} {...p} />}</Field>
        {valid && <div><p className="mb-2">Fans pay {moneyExact(withVat(pence))}. When it&apos;s billed on its own, {moneyExact(pence)} splits like this:</p><SplitBar split={splitCharge(pence)} creatorLabel="You" /></div>}
        <Field label="Short description">{(p) => <Input maxLength={100} value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} {...p} />}</Field>
        <Field label="What members get" hint="One on each line.">{(p) => <Textarea rows={4} value={d.benefits} onChange={(e) => setD({ ...d, benefits: e.target.value })} {...p} />}</Field>
        {c.discord && <Field label="Discord role" hint={`Given to members in ${c.discord}, and removed when they leave.`}>{(p) => <Input maxLength={40} value={d.discordRole} onChange={(e) => setD({ ...d, discordRole: e.target.value })} {...p} />}</Field>}
        <Button type="submit" disabled={!d.name.trim() || !valid}>Save tier</Button>
      </form>}</Dialog>
    </>;
  }}</Studio>;
}
