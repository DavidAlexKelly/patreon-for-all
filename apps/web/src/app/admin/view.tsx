"use client";

import Link from "next/link";
import { useState } from "react";
import { StaffOnly } from "@/components/guard";
import { OrderList } from "@/components/order";
import { BusyButton, Button, Dialog, Empty, Input, Tabs, Tag, say } from "@/components/ui";
import { dateTime, fullDate, moneyExact } from "@app/shared/format";
import { actions, useStore } from "@/lib/store";
import { billStatus } from "../memberships/view";
import type { Bill, Report } from "@app/shared/types";

export function Admin() {
  const s = useStore();
  const [tab, setTab] = useState("reports"), [q, setQ] = useState(""), [down, setDown] = useState<Report | null>(null), [refund, setRefund] = useState<string | null>(null), [pause, setPause] = useState(false);
  const name = (id: string | null) => s.people.find((u) => u.id === id)?.name ?? "Deleted account";
  const total = (b?: Bill) => moneyExact((b?.vatPence ?? 0) + (b?.lines ?? []).reduce((a, l) => a + l.pence, 0));
  const open = s.reports.filter((r) => r.status === "open");
  return <StaffOnly>{(v) => (
    <div className="wrap py-10">
      <h1 className="mb-6 text-5xl">Staff area</h1>
      <Tabs label="Staff sections" value={tab} onChange={setTab} items={[{ id: "reports", label: `Reports (${open.length})` }, { id: "orders", label: `Commissions (${s.orders.filter((o) => o.status === "problem").length})` }, { id: "people", label: "People" }, { id: "billing", label: "Billing" }, { id: "log", label: "Log" }]} />
      <div className="py-8">
        {tab === "reports" && (open.length ? <ul className="divide-y-2 divide-line border-y-2 border-line">{open.map((r) => <li key={r.id} className="grid gap-4 py-5 md:grid-cols-[1fr_auto]"><div><Tag tone="pink">{r.reason}</Tag><h2 className="mt-2 text-xl"><Link href={r.href} className="hover:underline">{r.targetLabel}</Link></h2>{r.detail && <p className="mt-1">{r.detail}</p>}<p className="mt-1 text-sm text-soft">Reported by {name(r.by)}, {dateTime(r.at)}</p>{r.messages && <details className="mt-3"><summary className="font-bold text-blue">Read the conversation</summary><ul className="mt-2 space-y-1">{r.messages.map((m) => <li key={m.id}><strong>{name(m.from)}</strong>: {m.text}</li>)}</ul></details>}</div><div className="flex items-start gap-2"><BusyButton small look="line" onClick={async () => { if (await actions.resolveReport(r.id, "dismissed")) say("Report dismissed"); }}>Dismiss</BusyButton>{(r.targetType === "post" || r.targetType === "comment") && <Button small look="danger" onClick={() => setDown(r)}>Take down</Button>}</div></li>)}</ul> : <Empty title="No open reports">New reports appear here, newest first.</Empty>)}
        {tab === "orders" && (s.orders.some((o) => o.status === "problem") ? <OrderList creator={false} orders={s.orders.filter((o) => o.status === "problem")} who={(o) => `Between ${o.client} and ${s.creators.find((c) => c.id === o.creatorId)?.name ?? "a closed page"}`} /> : <Empty title="No commissions need a decision">When two people can&apos;t agree, it appears here. You decide how much is refunded.</Empty>)}
        {tab === "people" && <><Input type="search" aria-label="Search people" placeholder="Name or email" className="max-w-72" value={q} onChange={(e) => setQ(e.target.value)} /><ul className="mt-4 divide-y-2 divide-line">{s.people.filter((u) => u.email).filter((u) => `${u.name} ${u.email}`.toLowerCase().includes(q.toLowerCase())).map((u) => <li key={u.id} className="flex flex-wrap items-center gap-3 py-3"><div className="mr-auto"><strong>{u.name}</strong> {u.role !== "fan" && <Tag>{u.role === "admin" ? "Staff" : "Creator"}</Tag>} {u.suspended && <Tag tone="danger">Suspended</Tag>}<span className="block text-sm text-soft">{u.email}</span></div>{u.id !== v.id && <BusyButton small look={u.suspended ? "line" : "quiet"} onClick={async () => { if (await actions.suspend(u.id, !u.suspended)) say(u.suspended ? "Account restored" : "Account suspended"); }}>{u.suspended ? "Restore" : "Suspend"}</BusyButton>}</li>)}</ul></>}
        {tab === "billing" && <div className="space-y-12">
          <section className={`rounded-xl p-6 ${s.renewalsPaused ? "bg-yellow" : "bg-wash"}`}><h2 className="text-2xl">{s.renewalsPaused ? "Payments are paused" : "Payments are running"}</h2><p className="mt-1 mb-4 max-w-xl">{s.renewalsPaused ? "Nobody is being charged. Members keep their access." : "Pausing stops every charge at once, including new members joining. Members keep their access."}</p>{s.renewalsPaused ? <BusyButton onClick={async () => { if (await actions.setRenewalsPaused(false)) say("Payments restarted"); }}>Restart payments</BusyButton> : <Button look="danger" onClick={() => setPause(true)}>Pause all payments</Button>}</section>
          <section><h2 className="text-2xl">Bills</h2><div className="overflow-x-auto"><table className="mt-3 w-full min-w-[36rem] text-left"><thead><tr className="border-b-2 border-line"><th scope="col" className="py-2">Person</th><th scope="col">Date</th><th scope="col">Status</th><th scope="col" className="text-right">Total</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead><tbody>{s.bills.map((b) => <tr key={b.id} className="border-b-2 border-line"><th scope="row" className="py-3">{name(b.userId)}</th><td>{fullDate(b.date)}</td><td><Tag tone={b.status === "paid" ? "blue" : "yellow"}>{billStatus[b.status]}</Tag></td><td className="text-right tabular-nums">{total(b)}</td><td className="text-right">{b.status === "paid" && <Button small look="quiet" onClick={() => setRefund(b.id)}>Refund</Button>}</td></tr>)}</tbody></table></div></section>
        </div>}
        {tab === "log" && <ul className="divide-y-2 divide-line">{s.audit.map((a) => <li key={a.id} className="py-3"><strong>{a.who}</strong>: {a.action}<span className="block text-sm text-soft">{dateTime(a.at)}</span></li>)}</ul>}
      </div>
      <Dialog open={!!down} onClose={() => setDown(null)} title="Take this down?">{down && <><p>“{down.targetLabel}” will stop being visible. {down.targetType === "post" ? "It goes back to the creator's drafts, and they can appeal." : "The comment and its replies are deleted."}</p><div className="mt-6 flex gap-3"><BusyButton look="danger" onClick={async () => { if (await actions.resolveReport(down.id, "removed")) say("Taken down"); setDown(null); }}>Take down</BusyButton><Button look="quiet" onClick={() => setDown(null)}>Leave it up</Button></div></>}</Dialog>
      <Dialog open={!!refund} onClose={() => setRefund(null)} title="Refund this bill?"><p>The full {total(s.bills.find((b) => b.id === refund))} goes back to the fan, and what it paid for ends now. This can&apos;t be undone.</p><div className="mt-6 flex gap-3"><BusyButton look="danger" onClick={async () => { if (await actions.refund(refund!)) say("Bill refunded"); setRefund(null); }}>Refund bill</BusyButton><Button look="quiet" onClick={() => setRefund(null)}>Don&apos;t refund</Button></div></Dialog>
      <Dialog open={pause} onClose={() => setPause(false)} title="Pause all payments?"><p>Nobody will be charged until you restart them, and nobody new can join. Months missed while paused are never billed later.</p><div className="mt-6 flex gap-3"><BusyButton look="danger" onClick={async () => { if (await actions.setRenewalsPaused(true)) say("Payments paused"); setPause(false); }}>Pause payments</BusyButton><Button look="quiet" onClick={() => setPause(false)}>Keep them running</Button></div></Dialog>
    </div>
  )}</StaffOnly>;
}
