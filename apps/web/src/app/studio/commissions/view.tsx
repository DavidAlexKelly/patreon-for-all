"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { OrderList, isLive } from "@/components/order";
import { SplitBar } from "@/components/split";
import { Studio } from "@/components/studio";
import { BusyButton, Button, ButtonLink, Dialog, Empty, Field, Input, Select, Textarea, say, useSubmit } from "@/components/ui";
import { splitCharge, withVat } from "@app/shared/billing";
import { commissionRules as rules } from "@app/shared/config";
import { money, moneyExact, plural } from "@app/shared/format";
import type { Creator, Offer } from "@app/shared/types";
import { actions, useStore } from "@/lib/store";

type Draft = { id?: string; title: string; description: string; price: string; days: string; changes: string };
export function StudioCommissions() { return <Studio title="Commissions">{(c) => <Body c={c} />}</Studio>; }

function Body({ c }: { c: Creator }) {
  const s = useStore(), [d, setD] = useState<Draft | null>(null);
  const orders = s.orders.filter((o) => o.creatorId === c.id).sort((a, b) => b.changedAt.localeCompare(a.changedAt)), now = orders.filter(isLive), old = orders.filter((o) => !isLive(o));
  const offers = s.offers.filter((f) => f.creatorId === c.id), live = offers.filter((f) => !f.closed), shut = offers.filter((f) => f.closed);
  const paying = c.payingMembers ?? 0, short = paying < rules.minMembers;
  const save = async (p: Partial<Creator>, text: string) => { if (await actions.updateCreator(p)) say(text); };
  const pence = d ? Math.round(Number(d.price) * 100) : 0, ok = pence >= rules.minPence && pence <= rules.maxPence;
  const [busy, submit] = useSubmit(async () => { if (d && ok && (await actions.saveOffer({ id: d.id, title: d.title.trim(), description: d.description.trim(), pricePence: pence, days: Number(d.days), changes: Number(d.changes), closed: false }))) { setD(null); say("Commission saved"); } });
  const fresh = () => setD({ title: "", description: "", price: "50", days: "21", changes: "2" });
  const resave = (f: Offer, closed: boolean) => actions.saveOffer({ id: f.id, title: f.title, description: f.description, pricePence: f.pricePence, days: f.days, changes: f.changes, closed });

  return (
    <div className="space-y-12">
      {short && !c.commissionsOpen ? (
        <section className="rounded-xl bg-butter p-6"><h2 className="text-2xl">Commissions open at {rules.minMembers} paying members</h2>
          <p className="mt-2">You have {plural(paying, "paying member")}. A commission is one piece of work you make for one person, paid for once. You can set up what you&apos;ll offer now, and switch it on when you get there.</p>
          <progress aria-label="Paying members" className="mt-4 h-3 w-full max-w-md" max={rules.minMembers} value={paying} /></section>
      ) : (
        <section className={`rounded-xl p-6 ${c.commissionsOpen && !short ? "bg-wash" : "bg-butter"}`}>
          <h2 className="text-2xl">{!c.commissionsOpen ? "Commissions are off" : short ? "New requests are paused" : c.commissions === "full" ? "You're fully booked" : c.commissions === "closed" ? "Nearly there" : "You're taking commissions"}</h2>
          <p className="mt-2">{!c.commissionsOpen ? "Your page doesn't show them. Work you've already started carries on." : short ? `You have ${plural(paying, "paying member")}, and need ${rules.minMembers}. Work you've already started carries on.` : c.commissions === "full" ? "New requests open again when you finish something." : c.commissions === "closed" ? (c.payoutsReady ? "Add something to offer below, and people can start asking." : "Set up payouts first, so you can be paid.") : "People can ask from the Commissions tab on your page."}</p>
          <div className="mt-4 flex flex-wrap gap-3">{c.commissionsOpen ? <BusyButton look="line" onClick={() => save({ commissionsOpen: false }, "Commissions switched off")}>Stop taking commissions</BusyButton> : <BusyButton onClick={() => save({ commissionsOpen: true }, "Commissions switched on")}>Start taking commissions</BusyButton>}{!c.payoutsReady && <ButtonLink look="line" href="/studio/settings">Set up payouts</ButtonLink>}</div>
        </section>
      )}

      {orders.length > 0 && <section><h2 className="mb-3 text-2xl">Requests and work</h2>{now.length ? <OrderList orders={now} creator who={(o) => `For ${o.client}`} /> : <p className="text-soft">Nothing on the go.</p>}
        {old.length > 0 && <details className="mt-4"><summary className="font-bold text-blue">Finished and closed ({old.length})</summary><div className="mt-3"><OrderList orders={old} creator who={(o) => `For ${o.client}`} /></div></details>}</section>}

      <section><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-2xl">What you offer</h2>{live.length > 0 && <Button look="line" small onClick={fresh}><Plus size={16} />Add another</Button>}</div>
        {live.length ? <ul className="mt-4 divide-y-2 divide-line border-y-2 border-line">{live.map((f) => <li key={f.id} className="grid gap-x-8 gap-y-3 py-5 md:grid-cols-[1fr_18rem]">
          <div><h3 className="text-xl">{f.title}</h3><p className="mt-1">From <strong>{money(f.pricePence)}</strong>. They pay {money(withVat(f.pricePence))} with VAT. {plural(f.days, "day")}, {f.changes ? plural(f.changes, "round of changes", "rounds of changes") : "no changes"}.</p>{f.description && <p className="mt-2 whitespace-pre-wrap text-soft">{f.description}</p>}</div>
          <div className="space-y-3"><SplitBar split={splitCharge(f.pricePence)} creatorLabel="You" /><div className="flex gap-1"><Button small look="quiet" aria-label={`Edit ${f.title}`} onClick={() => setD({ id: f.id, title: f.title, description: f.description, price: String(f.pricePence / 100), days: String(f.days), changes: String(f.changes) })}>Edit</Button><BusyButton small look="quiet" aria-label={`Stop offering ${f.title}`} onClick={async () => { if (await resave(f, true)) say(`${f.title} is no longer offered`); }}>Stop offering</BusyButton></div></div>
        </li>)}</ul> : <div className="mt-4"><Empty title="Say what you'll make" action={<Button onClick={fresh}>Add a commission</Button>}>Give each one a starting price and a rough time. You agree the final price with each person.</Empty></div>}
        {shut.length > 0 && <div className="mt-6"><h3 className="text-lg">No longer offered</h3><ul>{shut.map((f) => <li key={f.id} className="flex items-center gap-3"><span className="mr-auto">{f.title}, {money(f.pricePence)}</span><BusyButton small look="quiet" onClick={async () => { if (await resave(f, false)) say(`${f.title} is offered again`); }}>Offer again</BusyButton></li>)}</ul></div>}</section>

      <section className="max-w-xl space-y-5"><h2 className="text-2xl">Who and how many</h2>
        <Field label="Who can ask">{(p) => <Select className="max-w-72" value={c.commissionsFrom} onChange={(e) => void save({ commissionsFrom: e.target.value as Creator["commissionsFrom"] }, "Saved")} {...p}><option value="anyone">Anyone with an account</option><option value="members">Your paying members only</option></Select>}</Field>
        <Field label="How many at once" hint="New requests stop when you have this many paid for and unfinished.">{(p) => <Select className="max-w-32" value={c.commissionSlots} onChange={(e) => void save({ commissionSlots: Number(e.target.value) }, "Saved")} {...p}>{[1, 2, 3, 4, 5, 8, 10, 15, 20, 30, 50].map((n) => <option key={n} value={n}>{n}</option>)}</Select>}</Field></section>

      <Dialog open={!!d} onClose={() => setD(null)} title={d?.id ? "Edit commission" : "New commission"} wide>{d && <form className="space-y-5" onSubmit={submit}>
        <Field label="What is it?" hint="For example, a character portrait.">{(p) => <Input required maxLength={60} value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} {...p} />}</Field>
        <Field label="Details" hint="What's included, what you won't do, and what you need from them.">{(p) => <Textarea rows={4} maxLength={600} value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} {...p} />}</Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Price from, in pounds" error={d.price && !ok ? `${money(rules.minPence)} to ${money(rules.maxPence)}` : null}>{(p) => <Input type="number" inputMode="decimal" step="0.01" required value={d.price} onChange={(e) => setD({ ...d, price: e.target.value })} {...p} />}</Field>
          <Field label="Days to finish">{(p) => <Input type="number" min={1} max={rules.maxDays} required value={d.days} onChange={(e) => setD({ ...d, days: e.target.value })} {...p} />}</Field>
          <Field label="Rounds of changes">{(p) => <Input type="number" min={0} max={rules.maxChanges} required value={d.changes} onChange={(e) => setD({ ...d, changes: e.target.value })} {...p} />}</Field>
        </div>
        {ok && <div><p className="mb-2">They pay {moneyExact(withVat(pence))}. The {moneyExact(pence)} before VAT splits like this:</p><SplitBar split={splitCharge(pence)} creatorLabel="You" /></div>}
        <Button type="submit" disabled={busy || !d.title.trim() || !ok}>Save commission</Button>
      </form>}</Dialog>
    </div>
  );
}
