"use client";

import { Printer } from "lucide-react";
import Link from "next/link";
import { SignedIn, Waiting } from "@/components/guard";
import { methodName } from "@/components/payment";
import { SplitBar } from "@/components/split";
import { Button, Tag } from "@/components/ui";
import { splitBill, sumSplits } from "@app/shared/billing";
import { fullDate, moneyExact } from "@app/shared/format";
import { useStore } from "@/lib/store";
import { billStatus } from "../../view";

export function BillView({ id }: { id: string }) {
  const s = useStore();
  return (
    <SignedIn load={`bill/${encodeURIComponent(id)}`}>{(v) => {
      const b = s.bills.find((x) => x.id === id && x.userId === v.id);
      if (!b) return <Waiting />;
      const net = b.lines.reduce((a, l) => a + l.pence, 0);
      const row = "flex justify-between gap-4";
      return (
        <div className="wrap max-w-2xl py-10">
          <Link href="/memberships" className="font-bold text-blue underline print:hidden">All memberships</Link>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><h1 className="text-4xl">Bill for {fullDate(b.date)}</h1><Button look="line" small className="print:hidden" onClick={() => window.print()}><Printer size={16} />Print</Button></div>
          <p className="mt-3 flex flex-wrap items-center gap-2">{methodName[b.method]} <Tag tone={b.status === "paid" ? "blue" : "yellow"}>{billStatus[b.status]}</Tag></p>
          <dl className="mt-8 space-y-3 text-lg">
            {b.lines.map((l, i) => <div key={i} className={row}><dt><strong>{s.creators.find((c) => c.id === l.creatorId)?.name ?? "Closed account"}</strong><span className="block text-base text-soft">{l.label}</span></dt><dd className="tabular-nums">{moneyExact(l.pence)}</dd></div>)}
            <div className={row}><dt>VAT</dt><dd className="tabular-nums">{moneyExact(b.vatPence)}</dd></div>
            {b.status === "paid" && b.refundPence > 0 && <div className={row}><dt>Refunded</dt><dd className="tabular-nums">-{moneyExact(b.refundPence)}</dd></div>}
            <div className={`${row} border-t-2 border-line pt-3 font-display text-2xl font-bold`}><dt>{b.status === "paid" && b.refundPence > 0 ? "You paid" : "Total"}</dt><dd className="tabular-nums">{moneyExact(net + b.vatPence - (b.status === "paid" ? b.refundPence : 0))}</dd></div>
          </dl>
          {!b.refundPence && <><h2 className="mt-12 mb-3 text-2xl">Where it {b.status === "paid" ? "went" : "would go"}, before VAT</h2>
          <SplitBar split={sumSplits(splitBill(b.lines.map((l) => l.pence), b.feePence))} creatorLabel={b.lines.length > 1 ? "Creators" : "Creator"} /></>}
        </div>
      );
    }}</SignedIn>
  );
}
