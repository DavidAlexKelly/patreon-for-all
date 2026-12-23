"use client";

import { useEffect, useState } from "react";
import { Studio } from "@/components/studio";
import { minPayoutPence, payoutDay } from "@app/shared/config";
import { money } from "@app/shared/format";
import { BusyButton, Button, Check, Field, Input, Select, Tag, say } from "@/components/ui";
import { actions, useStore } from "@/lib/store";
import type { Creator } from "@app/shared/types";

export function CreatorSettings() { return <Studio title="Settings">{(c) => <Sections key={c.id} c={c} />}</Studio>; }
function Sections({ c }: { c: Creator }) {
  const [off, setOff] = useState(String(c.yearlyDiscount));
  const n = Number(off), ok = Number.isInteger(n) && n >= 0 && n <= 50 && off !== "";
  const { stripeKey } = useStore();
  // Back from Stripe's pages, so ask what they decided.
  useEffect(() => { if (stripeKey && new URLSearchParams(location.search).has("payouts")) void actions.checkPayouts(); }, [stripeKey]);
  const toStripe = async () => { const r = await actions.payoutPage(); if (r?.url) location.assign(r.url); };
  const save = async (p: Partial<Creator>, text: string) => { if (await actions.updateCreator(p)) say(text); };
  return (
    <div className="max-w-2xl space-y-12">
      <section><h2 className="text-2xl">Payouts</h2>{c.payoutsReady ? <><p className="mt-2 flex flex-wrap items-center gap-2"><Tag>Verified</Tag>What you earn each month is paid on the {payoutDay}th of the next one.</p><p className="mt-2 text-soft">Less than {money(minPayoutPence)} is added to the next month instead. If you close your account, we send whatever is left.</p>{stripeKey && <BusyButton look="line" className="mt-4" onClick={toStripe}>See payouts and bank details</BusyButton>}</>
        : <><p className="mt-2">Stripe checks who you are and holds your bank details. We never see them. You can take paid members once this is done.</p>{stripeKey ? <><BusyButton className="mt-4" onClick={toStripe}>Set up payouts with Stripe</BusyButton><p className="mt-3 text-sm text-soft">This opens Stripe&apos;s site, then brings you back. Checks can take a day or two. For now, you need a UK bank account.</p></> : <><BusyButton className="mt-4" onClick={() => save({ payoutsReady: true }, "Payouts are ready")}>Set up payouts</BusyButton><p className="mt-3 text-sm text-soft">Test mode. This marks the step as done, and no bank is involved.</p></>}</>}</section>
      <section><h2 className="text-2xl">Longer plans</h2><p className="mt-2 text-soft">Fewer card charges means more of the money reaches you.</p>
        <Check label="Offer payment every 3 months" checked={c.quarterly} onChange={(e) => void save({ quarterly: e.target.checked }, "Plans saved")} /><Check label="Offer yearly payment" checked={c.yearly} onChange={(e) => void save({ yearly: e.target.checked }, "Plans saved")} />
        {c.yearly && <form className="mt-2 flex items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (ok) void save({ yearlyDiscount: n }, "Discount saved"); }}><div className="w-56"><Field label="Yearly discount, as a percentage" error={ok ? null : "Enter a whole number from 0 to 50."}>{(p) => <Input type="number" min={0} max={50} value={off} onChange={(e) => setOff(e.target.value)} {...p} />}</Field></div><Button type="submit" look="line" disabled={!ok}>Save discount</Button></form>}</section>
      <section><h2 className="mb-4 text-2xl">Messages</h2><Field label="Who can message you">{(p) => <Select className="max-w-72" value={c.messagesFrom} onChange={(e) => void save({ messagesFrom: e.target.value as Creator["messagesFrom"] }, "Message settings saved")} {...p}><option value="members">Your members, including free ones</option><option value="anyone">Anyone with an account</option><option value="nobody">Nobody</option></Select>}</Field></section>
      <section><h2 className="text-2xl">Discord</h2><p className="mt-2">Automatic Discord roles aren&apos;t connected yet.</p></section>
    </div>
  );
}
