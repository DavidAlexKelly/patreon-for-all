"use client";

import { useState } from "react";
import { Studio } from "@/components/studio";
import { Button, Check, Field, Input, Select, Tag, say } from "@/components/ui";
import { actions } from "@/lib/store";
import type { Creator } from "@/lib/types";

export function CreatorSettings() { return <Studio title="Settings">{(c) => <Sections key={c.id} c={c} />}</Studio>; }
function Sections({ c }: { c: Creator }) {
  const [off, setOff] = useState(String(c.yearlyDiscount));
  const [server, setServer] = useState("");
  const n = Number(off), ok = Number.isInteger(n) && n >= 0 && n <= 50 && off !== "";
  const save = (p: Partial<Creator>, text: string) => { actions.updateCreator(c.id, p); say(text); };
  return (
    <div className="max-w-2xl space-y-12">
      <section><h2 className="text-2xl">Payouts</h2>{c.payoutsReady ? <><p className="mt-2 flex flex-wrap items-center gap-2"><Tag>Verified</Tag>Paid to the account ending 0123 on the 5th of each month.</p><Button className="mt-4" look="line" onClick={() => say("Stripe's account page will open here")}>Update bank details</Button></>
        : <><p className="mt-2">Stripe checks who you are and holds your bank details. We never see them. You can take paid members once this is done.</p><Button className="mt-4" onClick={() => save({ payoutsReady: true }, "Payouts are ready")}>Set up payouts with Stripe</Button><p className="mt-3 text-sm text-soft">Demo only. This marks the step as done.</p></>}</section>
      <section><h2 className="text-2xl">Longer plans</h2><p className="mt-2 text-soft">Fewer card charges means more of the money reaches you.</p>
        <Check label="Offer payment every 3 months" checked={c.quarterly} onChange={(e) => save({ quarterly: e.target.checked }, "Plans saved")} /><Check label="Offer yearly payment" checked={c.yearly} onChange={(e) => save({ yearly: e.target.checked }, "Plans saved")} />
        {c.yearly && <form className="mt-2 flex items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (ok) save({ yearlyDiscount: n }, "Discount saved"); }}><div className="w-56"><Field label="Yearly discount, as a percentage" error={ok ? null : "Enter a whole number from 0 to 50."}>{(p) => <Input type="number" min={0} max={50} value={off} onChange={(e) => setOff(e.target.value)} {...p} />}</Field></div><Button type="submit" look="line" disabled={!ok}>Save discount</Button></form>}</section>
      <section><h2 className="mb-4 text-2xl">Messages</h2><Field label="Who can message you">{(p) => <Select className="max-w-72" value={c.messagesFrom} onChange={(e) => save({ messagesFrom: e.target.value as Creator["messagesFrom"] }, "Message settings saved")} {...p}><option value="members">Your members, including free ones</option><option value="anyone">Anyone with an account</option><option value="nobody">Nobody</option></Select>}</Field></section>
      <section><h2 className="text-2xl">Discord</h2>{c.discord ? <><p className="mt-2">Connected to <strong>{c.discord}</strong>. Set a role for each tier on the Tiers page.</p><Button className="mt-4" look="line" onClick={() => save({ discord: null }, "Discord disconnected")}>Disconnect</Button></>
        : <form className="mt-2" onSubmit={(e) => { e.preventDefault(); save({ discord: server.trim() }, "Discord connected"); }}><p className="mb-4">Give members a role in your server when they join, and remove it when they leave.</p><div className="flex flex-wrap items-end gap-3"><div className="w-64"><Field label="Server name">{(p) => <Input required value={server} onChange={(e) => setServer(e.target.value)} {...p} />}</Field></div><Button type="submit" disabled={!server.trim()}>Connect Discord</Button></div><p className="mt-3 text-sm text-soft">Demo only. The real version signs in through Discord.</p></form>}</section>
    </div>
  );
}
