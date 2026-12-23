"use client";

import Link from "next/link";
import { type ReactNode, useRef, useState } from "react";
import { FilePicker, SentFiles, useFiles } from "@/components/files";
import { SignedIn, Waiting } from "@/components/guard";
import { orderStatus } from "@/components/order";
import { type PayForm, PaymentPicker, StripePicker } from "@/components/payment";
import { ReportButton } from "@/components/post";
import { Face } from "@/components/print";
import { SplitBar } from "@/components/split";
import { BusyButton, Button, Check, Choice, Dialog, Field, Input, Tag, Textarea, cx, say, useSubmit } from "@/components/ui";
import { splitCharge, vatOn, withVat } from "@app/shared/billing";
import { commissionRules as rules, limits } from "@app/shared/config";
import { dateTime, fullDate, moneyExact, plural } from "@app/shared/format";
import type { Creator, Order, OrderEvent, PaymentMethod, User } from "@app/shared/types";
import { actions, useStore } from "@/lib/store";

type Side = "client" | "creator" | "staff";
export function OrderView({ id }: { id: string }) {
  const s = useStore();
  return <SignedIn load={`order/${encodeURIComponent(id)}`}>{(v) => {
    const o = s.orders.find((x) => x.id === id), c = s.creators.find((x) => x.id === o?.creatorId);
    if (!o?.events || !c) return <Waiting />;
    const side: Side = o.userId === v.id ? "client" : c.userId === v.id ? "creator" : "staff", status = orderStatus(o, side === "creator");
    const talking = ["requested", "quoted", "paid", "delivered", "problem"].includes(o.status);
    return (
      <div className="wrap py-10">
        <Link href={side === "creator" ? "/studio/commissions" : side === "staff" ? "/admin" : "/commissions"} className="font-bold text-blue underline">{side === "staff" ? "Staff area" : "All commissions"}</Link>
        <div className="mt-4 flex flex-wrap items-center gap-3"><h1 className="text-4xl sm:text-5xl">{o.title}</h1><Tag tone={status.tone}>{status.text}</Tag></div>
        <p className="mt-2 text-lg">{side === "client" ? <>From <Link href={`/c/${c.slug}`} className="font-bold underline">{c.name}</Link></> : side === "creator" ? <>For {o.client}</> : <>For {o.client}, from {c.name}</>}</p>
        <div className="mt-8 grid items-start gap-x-14 gap-y-10 lg:grid-cols-[1fr_24rem] lg:grid-rows-[auto_1fr]">
          {/* On a phone, a creator reads the request before the form for answering it. Everyone else sees what to do first. */}
          <aside aria-label="What to do next" className={cx("space-y-8 lg:col-start-2 lg:row-start-1", side === "creator" && o.status === "requested" ? "order-2 lg:order-none" : "order-1 lg:order-none")}><Next key={o.status + o.changesUsed} o={o} c={c} v={v} side={side} /></aside>
          <aside aria-label="Price" className="order-3 space-y-8 lg:order-none lg:col-start-2 lg:row-start-2"><Facts o={o} side={side} /></aside>
          <div className={cx("min-w-0 lg:col-start-1 lg:row-span-2 lg:row-start-1", side === "creator" && o.status === "requested" ? "order-1 lg:order-none" : "order-2 lg:order-none")}><Story o={o} me={v} />{talking && <Reply o={o} />}
            {side !== "staff" && <div className="mt-6"><ReportButton targetType="order" targetId={o.id} /></div>}</div>
        </div>
      </div>
    );
  }}</SignedIn>;
}

/* What's been said and sent */

const titles: Partial<Record<OrderEvent["kind"], string>> = { brief: "The request", quote: "Price", delivery: "Finished work", changes: "Changes asked for", problem: "Problem reported" };
function Story({ o, me }: { o: Order; me: User }) {
  const s = useStore();
  return (
    <ol aria-label="What's happened so far" className="space-y-5">{o.events!.map((e) => {
      if (e.kind === "note") return <li key={e.id} className="border-l-4 border-line pl-4 text-soft"><p>{e.text}</p><p className="text-sm">{dateTime(e.at)}</p></li>;
      const name = s.people.find((p) => p.id === e.from)?.name ?? "Deleted account", title = titles[e.kind];
      return (
        <li key={e.id} className="flex gap-3">
          <span className="hidden sm:block"><Face name={name} size={44} /></span>
          <div className={cx("min-w-0 flex-1 rounded-xl p-4", e.kind === "delivery" ? "bg-yellow" : e.kind === "problem" ? "bg-blush" : e.from === me.id ? "bg-wash" : "border-2 border-line")}>
            <p className="text-sm"><strong>{e.from === me.id ? "You" : name}</strong>, {dateTime(e.at)}</p>
            {title && <h2 className="mt-1 text-xl">{title}</h2>}
            {e.text && <p className="mt-1 break-words whitespace-pre-wrap">{e.text}</p>}
            <SentFiles files={e.files} />
          </div>
        </li>
      );
    })}</ol>
  );
}

function Reply({ o }: { o: Order }) {
  const [text, setText] = useState(""), files = useFiles();
  const [busy, submit] = useSubmit(async () => { if (await actions.messageOrder(o.id, text, files.ids)) { setText(""); files.clear(); } });
  return (
    <form className="mt-8 space-y-3" onSubmit={submit}>
      <Field label="Write a message">{(p) => <Textarea rows={3} maxLength={limits.messageLength} value={text} onChange={(e) => setText(e.target.value)} {...p} />}</Field>
      <FilePicker files={files} />
      <Button type="submit" look="line" disabled={busy || files.busy || files.failed || o.busy || (!text.trim() && !files.ids.length)}>Send message</Button>
    </form>
  );
}

function Facts({ o, side }: { o: Order; side: Side }) {
  const rows: [string, ReactNode][] = [];
  if (o.dueAt && ["paid", "problem"].includes(o.status)) rows.push(["Due by", fullDate(o.dueAt)]);
  if (!["requested", "closed"].includes(o.status)) rows.push(["Changes included", `${o.changes}, ${o.changesUsed} used`]);
  if (o.refundPence) rows.push(["Refunded", moneyExact(o.refundPence)]);
  if (side === "creator" && o.status === "done") rows.push(["Joins your earnings", o.released ? "Done" : o.releaseAt ? fullDate(o.releaseAt) : ""]);
  if (side === "client" && o.billId) rows.push(["Receipt", <Link key="r" href={`/memberships/bills/${o.billId}`} className="font-bold text-blue underline">See the bill</Link>]);
  return <>
    <dl className="space-y-2">
      <div className="flex justify-between gap-4"><dt>{o.status === "requested" ? "Listed price" : "Price"}</dt><dd className="tabular-nums">{moneyExact(o.pricePence)}</dd></div>
      <div className="flex justify-between gap-4"><dt>VAT</dt><dd className="tabular-nums">{moneyExact(vatOn(o.pricePence))}</dd></div>
      <div className="flex justify-between gap-4 border-t-2 border-line pt-2 font-display text-xl font-bold"><dt>Total</dt><dd className="tabular-nums">{moneyExact(withVat(o.pricePence))}</dd></div>
      {rows.map(([k, x]) => <div key={k} className="flex justify-between gap-4"><dt className="text-soft">{k}</dt><dd className="text-right">{x}</dd></div>)}
    </dl>
    {!o.refundPence && !["closed", "cancelled"].includes(o.status) && <div><h2 className="mb-3 text-xl">Where the {moneyExact(o.pricePence)} goes</h2><SplitBar split={splitCharge(o.pricePence)} creatorLabel={side === "creator" ? "You" : "Creator"} /></div>}
  </>;
}

/* What to do next */

const Panel = ({ title, children }: { title: string; children: ReactNode }) => <section className="space-y-4 rounded-xl bg-wash p-6"><h2 className="text-2xl">{title}</h2>{children}</section>;

function Next({ o, c, v, side }: { o: Order; c: Creator; v: User; side: Side }) {
  if (o.busy) return <Panel title="One moment"><p>A payment or refund is going through. This page updates by itself when it&apos;s done.</p></Panel>;
  if (o.disputed) return <Panel title="The bank is deciding"><p>{side === "client" ? "You asked your bank to take this payment back" : "The client asked their bank to take this payment back"}. Nothing can change until the bank has decided.</p></Panel>;
  if (side === "staff") return <Staff o={o} />;
  const creator = side === "creator", other = creator ? o.client : c.name, working = ["paid", "delivered", "problem"].includes(o.status);
  const close = new Date(new Date(o.changedAt).getTime() + rules.answerDays * 86_400_000);
  return (
    <>
      {o.proposal && working && <Proposal o={o} mine={o.proposal.by === side} other={other} />}
      {o.status === "requested" && (creator ? <Quote o={o} /> : <Panel title="Waiting for an answer"><p>{other} will read your request, then send a price or say no. If they don&apos;t answer by {fullDate(close)}, it closes and you&apos;re not charged.</p><Decline o={o} creator={false} /></Panel>)}
      {o.status === "quoted" && (creator ? <Panel title="Waiting for payment"><p>You offered {moneyExact(o.pricePence)}, ready in {plural(o.days, "day")}. Don&apos;t start until they&apos;ve paid. If they haven&apos;t by {fullDate(close)}, this closes.</p><Requote o={o} /><Decline o={o} creator /></Panel> : <Pay o={o} c={c} v={v} />)}
      {o.status === "paid" && (creator ? <Deliver o={o} /> : <Panel title={`${other} is working on it`}><p>It&apos;s due by {fullDate(o.dueAt!)}. We&apos;re holding your money until you approve the work.</p></Panel>)}
      {o.status === "delivered" && (creator ? <Panel title="Waiting for approval"><p>{other} can approve the work or ask for changes. If they don&apos;t answer by {fullDate(o.reviewBy!)}, it&apos;s approved automatically.</p></Panel> : <Review o={o} other={other} />)}
      {o.status === "problem" && <Panel title="Staff are looking at this"><p>They&apos;ll read this page and decide. Nothing is paid or refunded until then. You can still agree something between you.</p>{!creator && o.wasDelivered && <BusyButton look="line" className="w-full" onClick={async () => { if (await actions.approveOrder(o.id)) say("Approved"); }}>It&apos;s sorted. Approve the work</BusyButton>}</Panel>}
      {o.status === "done" && <Panel title="Finished">{creator ? <p>{o.released ? "Your share is in your earnings, and is paid with your next monthly payout." : <>Your share joins your earnings on {fullDate(o.releaseAt!)}. Your first {rules.newCreatorJobs} commissions wait {rules.newCreatorDays} days, in case a bank takes a payment back.</>}</p> : <p>{other} is being paid. Your files stay on this page.</p>}</Panel>}
      {o.status === "cancelled" && <Panel title="Cancelled"><p>{creator ? "The payment went back to the client." : "Your money is on its way back. Banks usually take a few days."}</p></Panel>}
      {o.status === "closed" && <Panel title="Closed"><p>Nothing was charged.</p></Panel>}
      {working && <Trouble o={o} creator={creator} other={other} />}
    </>
  );
}

/** Price, days and changes, shared by the first quote and later ones. */
function Terms({ o, onDone }: { o: Order; onDone?: () => void }) {
  const [price, setPrice] = useState(String(o.pricePence / 100)), [days, setDays] = useState(String(o.days)), [changes, setChanges] = useState(String(o.changes)), [note, setNote] = useState("");
  const pence = Math.round(Number(price) * 100), ok = pence >= rules.minPence && pence <= rules.maxPence;
  const [busy, submit] = useSubmit(async () => { if (ok && (await actions.quoteOrder({ id: o.id, pricePence: pence, days: Number(days), changes: Number(changes), note }))) { say("Price sent"); onDone?.(); } });
  return (
    <form className="space-y-4" onSubmit={submit}>
      <Field label="Your price, in pounds" hint={ok ? `They pay ${moneyExact(withVat(pence))} with VAT. You get about ${moneyExact(splitCharge(pence).creator)}.` : undefined} error={ok ? null : `Enter ${moneyExact(rules.minPence)} to ${moneyExact(rules.maxPence)}.`}>{(p) => <Input type="number" inputMode="decimal" step="0.01" required value={price} onChange={(e) => setPrice(e.target.value)} {...p} />}</Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Days to finish">{(p) => <Input type="number" required min={1} max={rules.maxDays} value={days} onChange={(e) => setDays(e.target.value)} {...p} />}</Field>
        <Field label="Rounds of changes">{(p) => <Input type="number" required min={0} max={rules.maxChanges} value={changes} onChange={(e) => setChanges(e.target.value)} {...p} />}</Field>
      </div>
      <Field label="Note (optional)">{(p) => <Textarea rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} {...p} />}</Field>
      <Button type="submit" className="w-full" disabled={busy || !ok}>Send this price</Button>
    </form>
  );
}
const Quote = ({ o }: { o: Order }) => <Panel title="Can you take this on?"><p>Say yes by sending a price. It starts with what you listed.</p><Terms o={o} /><Decline o={o} creator /></Panel>;
function Requote({ o }: { o: Order }) {
  const [open, setOpen] = useState(false);
  return <><Button look="line" className="w-full" onClick={() => setOpen(true)}>Change the price</Button><Dialog open={open} onClose={() => setOpen(false)} title="Change the price"><Terms o={o} onDone={() => setOpen(false)} /></Dialog></>;
}
function Decline({ o, creator }: { o: Order; creator: boolean }) {
  const [open, setOpen] = useState(false), [note, setNote] = useState("");
  const [busy, submit] = useSubmit(async () => { if (await actions.declineOrder(o.id, note)) { setOpen(false); say(creator ? "Request declined" : "Request withdrawn"); } });
  return <><Button look="quiet" className="w-full" onClick={() => setOpen(true)}>{creator ? "Say no" : "Withdraw request"}</Button>
    <Dialog open={open} onClose={() => setOpen(false)} title={creator ? "Say no to this request?" : "Withdraw your request?"}><form className="space-y-4" onSubmit={submit}><Field label="Message (optional)">{(p) => <Textarea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} {...p} />}</Field><Button type="submit" disabled={busy}>{creator ? "Say no" : "Withdraw request"}</Button></form></Dialog></>;
}

function Pay({ o, c, v }: { o: Order; c: Creator; v: User }) {
  const s = useStore(), form = useRef<PayForm>(null), total = withVat(o.pricePence);
  const [method, setMethod] = useState<PaymentMethod>(v.paymentMethod), [agreed, setAgreed] = useState(false), [error, setError] = useState<string | null>(null);
  // The same key is sent if they press the button again, so a slow reply can't charge them twice.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, submit] = useSubmit(async () => {
    setError(null);
    try {
      const token = s.stripeKey ? await form.current?.token() : undefined;
      const r = await actions.payOrder({ id: o.id, pricePence: o.pricePence, method, key, token });
      say(r.waiting ? "Your bank is checking the payment" : `Paid. ${c.name} can start now`);
      window.scrollTo(0, 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work. Try again.");
      if (err instanceof Error && "status" in err && err.status === 402) setKey(crypto.randomUUID());
    }
  });
  return (
    <form className="space-y-5 rounded-xl bg-wash p-6" onSubmit={submit}>
      <h2 className="text-2xl">{c.name} said yes</h2>
      <p>{moneyExact(total)} including VAT, ready within {plural(o.days, "day")}, with {o.changes ? plural(o.changes, "round of changes", "rounds of changes") : "no changes"} included.</p>
      {s.stripeKey ? <StripePicker ref={form} viewer={v} pence={total} /> : <PaymentPicker value={method} onChange={(m) => { setMethod(m); setKey(crypto.randomUUID()); }} />}
      <p>We hold your money until you approve the work. If it isn&apos;t delivered within {rules.lateDays} days of the due date, you can cancel and get it all back.</p>
      <Check required checked={agreed} onChange={(e) => setAgreed(e.target.checked)} label={`I agree to pay ${moneyExact(total)} once, for work made for me`} />
      {error && <p role="alert" className="font-bold text-danger">{error}</p>}
      <Button type="submit" className="w-full" disabled={busy} aria-busy={busy}>{busy ? "Paying" : `Pay ${moneyExact(total)}`}</Button>
      <Decline o={o} creator={false} />
    </form>
  );
}

function Deliver({ o }: { o: Order }) {
  const [text, setText] = useState(""), files = useFiles();
  const [busy, submit] = useSubmit(async () => { if (await actions.deliverOrder(o.id, text, files.ids)) { files.clear(); say("Sent for approval"); } });
  return (
    <Panel title={o.changesUsed ? "Send the new version" : "Send the finished work"}>
      <p>Due by {fullDate(o.dueAt!)}. To share a draft, send it as a message instead.</p>
      <form className="space-y-4" onSubmit={submit}>
        <FilePicker files={files} label="Add finished files" />
        <Field label="Note" hint="If it isn't a file, say how they'll get it.">{(p) => <Textarea rows={3} maxLength={limits.messageLength} value={text} onChange={(e) => setText(e.target.value)} {...p} />}</Field>
        <Button type="submit" className="w-full" disabled={busy || files.busy || files.failed || (!text.trim() && !files.ids.length)}>Send for approval</Button>
      </form>
    </Panel>
  );
}

function Review({ o, other }: { o: Order; other: string }) {
  const [sure, setSure] = useState(false), [asking, setAsking] = useState(false), [text, setText] = useState(""), files = useFiles(), left = o.changes - o.changesUsed;
  const [busy, submit] = useSubmit(async () => { if (await actions.askChanges(o.id, text, files.ids)) { files.clear(); say("Changes asked for"); } });
  return (
    <Panel title="Your commission is ready">
      <p>Have a look. If we don&apos;t hear from you by <strong>{fullDate(o.reviewBy!)}</strong>, it&apos;s approved automatically.</p>
      <Button className="w-full" onClick={() => setSure(true)}>Approve</Button>
      {left > 0 ? <Button look="line" className="w-full" onClick={() => setAsking(true)}>Ask for changes ({left} left)</Button> : <p className="text-soft">You&apos;ve used all the changes included.</p>}
      <Dialog open={sure} onClose={() => setSure(false)} title="Approve this work?"><p>{other} will be paid. You can&apos;t ask for changes or a refund here after this.</p><div className="mt-6 flex gap-3"><BusyButton onClick={async () => { if (await actions.approveOrder(o.id)) say("Approved"); setSure(false); }}>Approve and pay {other}</BusyButton><Button look="quiet" onClick={() => setSure(false)}>Not yet</Button></div></Dialog>
      <Dialog open={asking} onClose={() => setAsking(false)} title="Ask for changes"><form className="space-y-4" onSubmit={submit}><Field label="What should be different?" hint={`This uses one of your ${plural(left, "remaining round", "remaining rounds")}.`}>{(p) => <Textarea rows={4} required maxLength={limits.messageLength} value={text} onChange={(e) => setText(e.target.value)} {...p} />}</Field><FilePicker files={files} /><Button type="submit" disabled={busy || !text.trim() || files.busy || files.failed}>Ask for changes</Button></form></Dialog>
    </Panel>
  );
}

function Proposal({ o, mine, other }: { o: Order; mine: boolean; other: string }) {
  const back = o.proposal!.refundPence, amount = back ? `a refund of ${moneyExact(back)}` : "no refund";
  const answer = async (accept: boolean, text: string) => { if (await actions.answerEnd(o.id, accept, back)) say(text); };
  return (
    <section className="space-y-4 rounded-xl bg-yellow p-6"><h2 className="text-2xl">{mine ? "You suggested ending this" : `${other} suggests ending this`}</h2>
      <p>It would end now, with {amount}.{mine && ` ${other} needs to agree.`}</p>
      {mine ? <BusyButton look="line" onClick={() => answer(false, "Offer taken back")}>Take it back</BusyButton> : <div className="flex flex-wrap gap-3"><BusyButton onClick={() => answer(true, "Agreed")}>Agree</BusyButton><BusyButton look="line" onClick={() => answer(false, "Offer turned down")}>No thanks</BusyButton></div>}
    </section>
  );
}

function Trouble({ o, creator, other }: { o: Order; creator: boolean; other: string }) {
  const total = withVat(o.pricePence), [now] = useState(() => Date.now());
  const [ending, setEnding] = useState(false), [problem, setProblem] = useState(false), [choice, setChoice] = useState<"all" | "part" | "none">("all"), [part, setPart] = useState(""), [text, setText] = useState("");
  const late = !creator && o.status === "paid" && !o.wasDelivered && now > new Date(o.dueAt!).getTime() + rules.lateDays * 86_400_000;
  const pence = choice === "all" ? total : choice === "none" ? 0 : Math.round(Number(part) * 100), ok = pence >= 0 && pence <= total && (choice !== "part" || pence > 0), atOnce = choice === "all" && (creator || late);
  const [busy, submit] = useSubmit(async () => { if (ok && (await actions.endOrder(o.id, pence))) { setEnding(false); say(atOnce ? "Commission cancelled" : "Offer sent"); } });
  const [busy2, submit2] = useSubmit(async () => { if (await actions.reportOrder(o.id, text)) { setProblem(false); say("Staff have been told"); } });
  return (
    <section className="space-y-2"><h2 className="text-xl">Something not right?</h2>
      <p className="text-soft">Try a message first. It&apos;s often the quickest way.</p>
      <div className="flex flex-wrap gap-2"><Button look="line" small onClick={() => setEnding(true)}>{late ? "Cancel and get a refund" : "End this early"}</Button>{o.status !== "problem" && <Button look="quiet" small onClick={() => setProblem(true)}>Report a problem</Button>}</div>
      <Dialog open={ending} onClose={() => setEnding(false)} title="End this early"><form className="space-y-4" onSubmit={submit}>
        <fieldset className="space-y-2"><legend className="mb-2 font-bold">{creator ? "How much should they get back?" : "How much should you get back?"}</legend>
          <Choice name="back" label="All of it" aside={moneyExact(total)} checked={choice === "all"} onChange={() => setChoice("all")} />
          <Choice name="back" label="Part of it" detail="For work that's partly done" checked={choice === "part"} onChange={() => setChoice("part")} />
          <Choice name="back" label="None of it" detail={creator ? "You keep the full price" : `${other} keeps the full price`} checked={choice === "none"} onChange={() => setChoice("none")} /></fieldset>
        {choice === "part" && <Field label="Refund, in pounds" error={part && !ok ? `Enter up to ${moneyExact(total)}.` : null}>{(p) => <Input type="number" inputMode="decimal" step="0.01" required className="max-w-40" value={part} onChange={(e) => setPart(e.target.value)} {...p} />}</Field>}
        <p>{atOnce ? (creator ? "This cancels the commission now and refunds the client in full." : "The work is very late, so you can cancel now without asking.") : `${other} has to agree. If they don't answer within ${rules.reviewDays} days, staff will look at it.`}</p>
        <Button type="submit" look={atOnce ? "danger" : "main"} disabled={busy || !ok}>{atOnce ? "Cancel and refund" : "Send this offer"}</Button>
      </form></Dialog>
      <Dialog open={problem} onClose={() => setProblem(false)} title="Report a problem"><form className="space-y-4" onSubmit={submit2}><Field label="What's gone wrong?" hint={`Staff and ${other} will both see this. The commission is paused until it's settled.`}>{(p) => <Textarea rows={5} required maxLength={limits.messageLength} value={text} onChange={(e) => setText(e.target.value)} {...p} />}</Field><Button type="submit" disabled={busy2 || !text.trim()}>Tell staff</Button></form></Dialog>
    </section>
  );
}

function Staff({ o }: { o: Order }) {
  const total = withVat(o.pricePence), [back, setBack] = useState(""), [note, setNote] = useState(""), pence = Math.round(Number(back) * 100), ok = back !== "" && pence >= 0 && pence <= total;
  const [busy, submit] = useSubmit(async () => { if (ok && (await actions.settleOrder(o.id, pence, note))) say("Decision made"); });
  if (!["paid", "delivered", "problem"].includes(o.status)) return <Panel title="Nothing to decide"><p>No money is being held for this commission.</p></Panel>;
  return (
    <Panel title="Make a decision"><p>We&apos;re holding {moneyExact(total)}. Whatever isn&apos;t refunded goes to the creator, less costs.</p>
      <form className="space-y-4" onSubmit={submit}>
        <Field label="Refund to the client, in pounds" hint={`From 0 to ${moneyExact(total)}.`} error={back && !ok ? `Enter 0 to ${moneyExact(total)}.` : null}>{(p) => <Input type="number" inputMode="decimal" step="0.01" min={0} required value={back} onChange={(e) => setBack(e.target.value)} {...p} />}</Field>
        <Field label="Reason" hint="Both people will see this.">{(p) => <Textarea rows={3} required maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} {...p} />}</Field>
        <Button type="submit" className="w-full" disabled={busy || !ok || !note.trim()}>{ok ? `Refund ${moneyExact(pence)} and finish` : "Finish"}</Button>
      </form></Panel>
  );
}
