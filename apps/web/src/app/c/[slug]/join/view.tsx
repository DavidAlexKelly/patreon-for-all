"use client";

import { useRef, useState } from "react";
import { SignedIn, Waiting } from "@/components/guard";
import { type PayForm, PaymentPicker, StripePicker } from "@/components/payment";
import { CreatorFace } from "@/components/print";
import { SplitBar } from "@/components/split";
import { Button, ButtonLink, Check, Choice, Empty, useSubmit } from "@/components/ui";
import { addMonths, intervalsFor, monthsIn, nextBillDate, priceFor, splitCharge, vatOn, withVat } from "@app/shared/billing";
import { fullDate, intervalName, money, moneyExact, per } from "@app/shared/format";
import { actions, joined, useStore } from "@/lib/store";
import type { Interval, PaymentMethod, User } from "@app/shared/types";

export function Join({ slug, tier }: { slug: string; tier?: string }) {
  return <SignedIn load={`creator/${encodeURIComponent(slug)}`}>{(viewer) => <Form slug={slug} tier={tier} viewer={viewer} />}</SignedIn>;
}

function Form({ slug, tier, viewer }: { slug: string; tier?: string; viewer: User }) {
  const s = useStore();
  const c = s.creators.find((x) => x.slug === slug);
  const tiers = s.tiers.filter((t) => t.creatorId === c?.id && !t.archived);
  const [tierId, setTierId] = useState<string | undefined>(tiers.some((t) => t.id === tier) ? tier : tiers[0]?.id);
  const [interval, setInterval] = useState<Interval>("month");
  const [method, setMethod] = useState<PaymentMethod>(viewer.paymentMethod);
  const [agreed, setAgreed] = useState(false);
  const [billId, setBillId] = useState<string | null>(null), [waiting, setWaiting] = useState(false), form = useRef<PayForm>(null);
  const [error, setError] = useState<string | null>(null);
  // The same key is sent if they press the button again, so a slow reply can't charge them twice.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, submit] = useSubmit(async () => {
    if (!c || !tierId) return;
    setError(null);
    try {
      const token = s.stripeKey ? await form.current?.token() : undefined;
      const r = await actions.join({ creatorId: c.id, tierId, interval, method, key, token });
      setWaiting(!!r.waiting);
      setBillId(r.id!);
      window.scrollTo(0, 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work. Try again.");
      if (err instanceof Error && "status" in err && err.status === 402) setKey(crypto.randomUUID());
    }
  });
  const change = <T,>(set: (v: T) => void) => (v: T) => { set(v); setKey(crypto.randomUUID()); };
  if (!c) return <Waiting />;
  const t = tiers.find((x) => x.id === tierId);

  if (billId && waiting) return (
    <div className="wrap max-w-2xl py-16">
      <h1 className="text-5xl">Your bank is checking the payment</h1>
      <p className="mt-4 text-xl">We&apos;ll email you when it&apos;s done, and {c.name} opens to you then. You don&apos;t need to pay again.</p>
      <div className="mt-8"><ButtonLink href="/memberships">Go to your memberships</ButtonLink></div>
    </div>
  );
  if (billId && t) return (
    <div className="wrap max-w-2xl py-16">
      <CreatorFace motif={c.motif} slug={c.slug} size={96} />
      <h1 className="mt-6 text-5xl">You&apos;ve joined {c.name}</h1>
      <p className="mt-4 text-xl">{t.name} posts are open to you now.</p>
      <div className="mt-8 flex flex-wrap gap-3"><ButtonLink href={`/c/${c.slug}`}>See the posts</ButtonLink><ButtonLink look="line" href={`/memberships/bills/${billId}`}>See your receipt</ButtonLink></div>
    </div>
  );
  if (viewer.creatorId === c.id) return <div className="wrap py-16"><Empty title="This is your own page" action={<ButtonLink href="/studio">Go to your studio</ButtonLink>} /></div>;
  const had = joined(s, c.id), over = had && (had.status === "paused" || had.status === "ending") && new Date(had.paidUntil) <= new Date();
  if (had && !over) return <div className="wrap py-16"><Empty title={`You're already a member of ${c.name}`} action={<ButtonLink href="/memberships">Manage membership</ButtonLink>} /></div>;
  if (!t || c.payoutsReady === false) return <div className="wrap py-16"><Empty title={`${c.name} isn't taking paid members yet`} action={<ButtonLink href={`/c/${c.slug}`}>Back to {c.name}</ButtonLink>}>You can still join for free.</Empty></div>;

  const price = priceFor(t.pricePence, interval, c.yearlyDiscount);
  const now = new Date();
  const renews = interval === "month" ? nextBillDate(now, viewer.billingDay) : addMonths(now, monthsIn[interval]);
  return (
    <form className="wrap grid gap-x-14 gap-y-10 py-10 lg:grid-cols-[1fr_24rem]" onSubmit={submit}>
      <div className="space-y-10">
        <h1 className="text-5xl">Join {c.name}</h1>
        <fieldset className="space-y-2"><legend className="mb-3 font-display text-2xl font-bold">Membership</legend>
          {tiers.map((x) => <Choice key={x.id} name="tier" checked={x.id === t.id} onChange={() => change(setTierId)(x.id)} label={x.name} detail={x.description} aside={money(withVat(x.pricePence))} />)}
        </fieldset>
        <fieldset className="space-y-2"><legend className="mb-3 font-display text-2xl font-bold">How often you pay</legend>
          {intervalsFor(c).map((i) => {
            const p = priceFor(t.pricePence, i, c.yearlyDiscount);
            const more = splitCharge(p).creator / monthsIn[i] - splitCharge(t.pricePence).creator;
            return <Choice key={i} name="interval" checked={i === interval} onChange={() => change(setInterval)(i)} label={intervalName[i]}
              detail={i === "year" && c.yearlyDiscount ? `You save ${c.yearlyDiscount}%${more > 0 ? `, and ${c.person.split(" ")[0]} still gets more` : ""}` : i === "quarter" ? "Fewer card charges, so more reaches the creator" : "On one bill with your other memberships"}
              aside={<>{money(withVat(p))} <span className="block text-sm font-normal text-soft">{per[i]}</span></>} />;
          })}
        </fieldset>
        {s.stripeKey ? <StripePicker ref={form} viewer={viewer} pence={withVat(price)} /> : <PaymentPicker value={method} onChange={change(setMethod)} />}
      </div>
      <aside className="h-fit space-y-6 lg:sticky lg:top-6">
        <div className="rounded-xl bg-wash p-6">
          <h2 className="text-2xl">Today</h2>
          <dl className="mt-4 space-y-2">
            <div className="flex justify-between gap-4"><dt>{t.name}, {intervalName[interval].toLowerCase()}</dt><dd className="tabular-nums">{moneyExact(price)}</dd></div>
            <div className="flex justify-between gap-4"><dt>VAT</dt><dd className="tabular-nums">{moneyExact(vatOn(price))}</dd></div>
            <div className="flex justify-between gap-4 border-t-2 border-line pt-3 font-display text-2xl font-bold"><dt>Total</dt><dd className="tabular-nums">{moneyExact(withVat(price))}</dd></div>
          </dl>
          <p className="mt-4">{interval === "month"
            ? <>Renews every month. Your next bill is on <strong>{fullDate(renews)}</strong>, with credit for any days you&apos;ve already paid for.</>
            : <>Renews {per[interval]} at {moneyExact(withVat(price))}, starting with your bill around <strong>{fullDate(renews)}</strong>.</>}</p>
          <p className="mt-3">Cancel online at any time. You have 14 days to change your mind.</p>
          <Check required checked={agreed} onChange={(e) => setAgreed(e.target.checked)} label={s.stripeKey ? "I agree to this repeating payment, using this card, until I cancel" : "I agree to this repeating payment until I cancel"} />
          {error && <p role="alert" className="mt-2 font-bold text-danger">{error}</p>}
          <Button type="submit" disabled={busy} aria-busy={busy} className="mt-3 w-full">{busy ? "Paying" : `Join and pay ${moneyExact(withVat(price))}`}</Button>
        </div>
        <div><h2 className="mb-3 text-xl">Where your {moneyExact(price)} goes</h2><SplitBar split={splitCharge(price)} creatorLabel={c.person} /></div>
      </aside>
    </form>
  );
}
