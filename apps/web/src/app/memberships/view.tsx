"use client";

import Link from "next/link";
import { useState } from "react";
import { SignedIn } from "@/components/guard";
import { methodName } from "@/components/payment";
import { Print } from "@/components/print";
import { SplitBar } from "@/components/split";
import { Button, ButtonLink, Choice, Dialog, Empty, Tag, say } from "@/components/ui";
import { intervalsFor, priceFor, splitBill, sumSplits, upcomingBill, vatOn, withVat } from "@/lib/billing";
import { fullDate, intervalName, money, moneyExact, per } from "@/lib/format";
import { actions, useStore } from "@/lib/store";
import type { Interval, Membership } from "@/lib/types";

const billTotal = (lines: { pence: number }[]) => withVat(lines.reduce((a, l) => a + l.pence, 0));

export function Memberships() {
  const s = useStore();
  const [edit, setEdit] = useState<Membership | null>(null);
  const [cancel, setCancel] = useState<Membership | null>(null);
  return (
    <SignedIn>{(v) => {
      const mine = s.memberships.filter((m) => m.userId === v.id);
      const paidIds = new Set(mine.map((m) => m.creatorId));
      const freeOnes = s.creators.filter((c) => !paidIds.has(c.id) && s.follows.some((f) => f.userId === v.id && f.creatorId === c.id));
      const bills = s.bills.filter((b) => b.userId === v.id).sort((a, b) => b.date.localeCompare(a.date));
      const next = upcomingBill(mine, v.billingDay, new Date());
      const creator = (id: string) => s.creators.find((c) => c.id === id);
      return (
        <div className="wrap py-10">
          <h1 className="text-5xl">Memberships</h1>
          <div className="mt-8 grid gap-x-14 gap-y-12 lg:grid-cols-[1fr_24rem]">
            <div className="space-y-12">
              <section aria-label="Paid memberships" className="space-y-6">
                {!mine.length && <Empty title="No paid memberships yet" action={<ButtonLink href="/explore">Find a creator</ButtonLink>}>When you join someone, their membership card appears here.</Empty>}
                {mine.map((m) => {
                  const c = creator(m.creatorId);
                  const t = s.tiers.find((x) => x.id === m.tierId);
                  if (!c || !t) return null;
                  const nt = m.next && s.tiers.find((x) => x.id === m.next!.tierId);
                  return (
                    <div key={m.id}>
                      <Link href={`/c/${c.slug}`} className="ticket flex overflow-hidden rounded-xl bg-blue text-white">
                        <div className="min-w-0 flex-1 p-5 sm:p-6"><h2 className="text-2xl sm:text-3xl">{c.name}</h2><p className="mt-1 text-lg">{t.name}</p><p className="mt-5">{moneyExact(withVat(m.pricePence))} {per[m.interval]}</p></div>
                        <div className="stub shrink-0"><Print motif={c.motif} seed={c.slug} className="size-full" /></div>
                      </Link>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        {m.status === "active" && <Button small look="quiet" onClick={() => setEdit(m)}>Change plan</Button>}
                        {m.status === "active" && <Button small look="quiet" onClick={() => { actions.setMembership(m.id, "paused"); say(`${c.name} paused`); }}>Pause</Button>}
                        {(m.status === "active" || m.status === "past_due") && <Button small look="quiet" onClick={() => setCancel(m)}>Cancel</Button>}
                        {m.status === "paused" && <><Tag tone="yellow">Paused. Open until {fullDate(m.paidUntil)}</Tag><Button small look="line" onClick={() => { actions.setMembership(m.id, "active"); say(`${c.name} restarted`); }}>Restart</Button></>}
                        {m.status === "ending" && <><Tag tone="yellow">Ends {fullDate(m.paidUntil)}</Tag><Button small look="line" onClick={() => { actions.setMembership(m.id, "active"); say(`You're staying with ${c.name}`); }}>Keep membership</Button></>}
                        {m.status === "past_due" && <Tag tone="danger">Payment failed</Tag>}
                        {nt && m.status === "active" && <p className="w-full px-3 text-sm">Changes to <strong>{nt.name}</strong> at {moneyExact(withVat(m.next!.pricePence))} {per[m.next!.interval]} on your next bill for it.</p>}
                      </div>
                    </div>
                  );
                })}
              </section>
              {freeOnes.length > 0 && <section aria-labelledby="free"><h2 id="free" className="text-2xl">Free memberships</h2>
                <ul className="mt-3 divide-y-2 divide-line">{freeOnes.map((c) => <li key={c.id} className="flex items-center justify-between gap-3 py-3"><Link href={`/c/${c.slug}`} className="font-bold hover:underline">{c.name}</Link><Button small look="quiet" onClick={() => { actions.toggleFollow(c.id); say(`You left ${c.name}`); }}>Leave</Button></li>)}</ul></section>}
              <section aria-labelledby="past"><h2 id="past" className="text-2xl">Past bills</h2>
                {bills.length ? <ul className="mt-3 divide-y-2 divide-line">{bills.map((b) => (
                  <li key={b.id}><Link href={`/memberships/bills/${b.id}`} className="flex flex-wrap items-center gap-x-4 py-3 hover:bg-wash"><span className="mr-auto font-bold underline">{fullDate(b.date)}</span>{b.status !== "paid" && <Tag tone="yellow">{b.status === "refunded" ? "Refunded" : "Failed"}</Tag>}<span className="tabular-nums">{moneyExact(billTotal(b.lines))}</span></Link></li>
                ))}</ul> : <p className="mt-3 text-soft">Your bills will be listed here.</p>}</section>
            </div>
            <aside className="h-fit rounded-xl bg-wash p-6">
              <h2 className="text-2xl">Your next bill</h2>
              {s.renewalsPaused ? <p className="mt-3">Renewals are paused while we check something. You won&apos;t be charged, and your memberships stay open.</p> : next.lines.length ? (
                <>
                  <p className="mt-1">{fullDate(next.date)}, by {methodName[v.paymentMethod].split(",")[0].toLowerCase()}</p>
                  <dl className="mt-5 space-y-3">
                    {next.lines.map((l) => <div key={l.membership.id} className="flex justify-between gap-4"><dt>{creator(l.membership.creatorId)?.name}{l.creditPence > 0 && <span className="block text-sm text-soft">Less {moneyExact(l.creditPence)} for days already paid</span>}</dt><dd className="tabular-nums">{moneyExact(l.pence)}</dd></div>)}
                    <div className="flex justify-between gap-4"><dt>VAT</dt><dd className="tabular-nums">{moneyExact(vatOn(next.netPence))}</dd></div>
                    <div className="flex justify-between gap-4 border-t-2 border-line pt-3 font-display text-2xl font-bold"><dt>Total</dt><dd className="tabular-nums">{moneyExact(withVat(next.netPence))}</dd></div>
                  </dl>
                  <h3 className="mt-6 mb-3 text-lg">Where it goes, before VAT</h3>
                  <SplitBar split={sumSplits(splitBill(next.lines.map((l) => l.pence)))} creatorLabel="Creators" />
                </>
              ) : <p className="mt-3">Nothing is due on {fullDate(next.date)}.</p>}
              <Link href="/settings?tab=payment" className="mt-6 inline-block font-bold text-blue underline">Change how you pay</Link>
            </aside>
          </div>
          <Dialog open={!!edit} onClose={() => setEdit(null)} title="Change plan" wide>{edit && <ChangePlan m={edit} onDone={() => setEdit(null)} />}</Dialog>
          <Dialog open={!!cancel} onClose={() => setCancel(null)} title={`Cancel ${creator(cancel?.creatorId ?? "")?.name ?? ""}?`}>
            {cancel && <><p>You won&apos;t be charged again. Paid posts stay open until <strong>{fullDate(cancel.paidUntil)}</strong>, then you&apos;ll become a free member.</p>
              <div className="mt-6 flex flex-wrap gap-3"><Button look="danger" onClick={() => { actions.setMembership(cancel.id, "ending"); setCancel(null); say("Membership cancelled"); }}>Cancel membership</Button><Button look="quiet" onClick={() => setCancel(null)}>Keep it</Button></div></>}
          </Dialog>
        </div>
      );
    }}</SignedIn>
  );
}

function ChangePlan({ m, onDone }: { m: Membership; onDone: () => void }) {
  const s = useStore();
  const c = s.creators.find((x) => x.id === m.creatorId)!;
  const [tierId, setTier] = useState(m.next?.tierId ?? m.tierId);
  const [interval, setInterval] = useState<Interval>(m.next?.interval ?? m.interval);
  const tiers = s.tiers.filter((t) => t.creatorId === c.id && (!t.archived || t.id === m.tierId));
  const price = priceFor(tiers.find((t) => t.id === tierId)!.pricePence, interval, c.yearlyDiscount);
  return (
    <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); actions.changePlan(m.id, tierId, interval); onDone(); say("Plan saved"); }}>
      <fieldset className="space-y-2"><legend className="mb-2 font-bold">Membership</legend>{tiers.map((t) => <Choice key={t.id} name="tier" label={t.name} detail={t.description} aside={money(withVat(t.pricePence))} checked={t.id === tierId} onChange={() => setTier(t.id)} />)}</fieldset>
      <fieldset className="space-y-2"><legend className="mb-2 font-bold">How often you pay</legend>{intervalsFor(c).map((i) => <Choice key={i} name="interval" label={intervalName[i]} checked={i === interval} onChange={() => setInterval(i)} />)}</fieldset>
      <p>From your next bill for this membership you&apos;ll pay <strong>{moneyExact(withVat(price))} {per[interval]}</strong>. Your current plan stays open until then.</p>
      <Button type="submit">Save plan</Button>
    </form>
  );
}
