"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FilePicker, useFiles } from "@/components/files";
import { SignedIn, Waiting } from "@/components/guard";
import { Button, ButtonLink, Empty, Field, Textarea, useSubmit } from "@/components/ui";
import { hasPaidAccess } from "@app/shared/access";
import { withVat } from "@app/shared/billing";
import { commissionRules as rules } from "@app/shared/config";
import { money, plural } from "@app/shared/format";
import type { Creator, Offer } from "@app/shared/types";
import { actions, joined, useStore } from "@/lib/store";

export function Ask({ slug, offer }: { slug: string; offer?: string }) {
  const s = useStore();
  return <SignedIn load={`creator/${encodeURIComponent(slug)}`}>{(v) => {
    const c = s.creators.find((x) => x.slug === slug), f = s.offers.find((x) => x.id === offer && x.creatorId === c?.id && !x.closed);
    if (!c) return <Waiting />;
    const back = <ButtonLink href={`/c/${c.slug}`}>Back to {c.name}</ButtonLink>, stop = (title: string, text: string) => <div className="wrap py-16"><Empty title={title} action={back}>{text}</Empty></div>, m = joined(s, c.id);
    if (v.creatorId === c.id) return stop("This is your own page", "You can't commission yourself.");
    if (c.commissions === "full") return stop(`${c.name} is fully booked`, "They have as many commissions as they can take. Try again later.");
    if (!f || c.commissions !== "open") return stop("That commission isn't available", `${c.name} isn't taking requests for it at the moment.`);
    if (c.commissionsFrom === "members" && !(m && hasPaidAccess(m, new Date()))) return <div className="wrap py-16"><Empty title="Commissions are for paying members" action={<ButtonLink href={`/c/${c.slug}/join`}>Join {c.name}</ButtonLink>}>Join any paid tier, then come back and ask.</Empty></div>;
    return <Form c={c} f={f} />;
  }}</SignedIn>;
}

function Form({ c, f }: { c: Creator; f: Offer }) {
  const router = useRouter(), [brief, setBrief] = useState(""), files = useFiles();
  const [busy, submit] = useSubmit(async () => { const r = await actions.requestOrder(f.id, brief, files.ids); if (r?.id) { files.clear(); router.push(`/commissions/${r.id}`); } });
  const steps = [`${c.name} reads your request, then says no or sends you a price.`, "You pay if you're happy with the price. We hold the money.", "They make it and send it to you on a private page.", `You have ${rules.reviewDays} days to approve it or ask for changes. Then they're paid.`];
  return (
    <div className="wrap grid gap-x-14 gap-y-10 py-10 lg:grid-cols-[1fr_22rem]">
      <form className="space-y-6" onSubmit={submit}>
        <h1 className="text-4xl sm:text-5xl">Ask {c.name} for a commission</h1>
        <div className="rounded-xl bg-wash p-5"><h2 className="text-2xl">{f.title}</h2>{f.description && <p className="mt-1 whitespace-pre-wrap">{f.description}</p>}<p className="mt-3">From <strong>{money(withVat(f.pricePence))}</strong> with VAT. Usually ready in {plural(f.days, "day")}.</p></div>
        <Field label="What would you like?" hint="Say what it's for, what must be in it, and when you need it by.">{(p) => <Textarea rows={8} required maxLength={rules.briefLength} value={brief} onChange={(e) => setBrief(e.target.value)} {...p} />}</Field>
        <div><p className="mb-2 font-bold">Pictures or files that help (optional)</p><FilePicker files={files} /></div>
        <Button type="submit" disabled={busy || !brief.trim() || files.busy || files.failed}>Send request</Button>
        <p className="text-soft">Sending a request is free. You only pay if you accept their price.</p>
      </form>
      <aside><h2 className="mb-4 text-2xl">What happens next</h2><ol className="space-y-4">{steps.map((t, i) => <li key={t} className="flex gap-3"><span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-yellow font-display font-bold">{i + 1}</span><span>{t}</span></li>)}</ol></aside>
    </div>
  );
}
