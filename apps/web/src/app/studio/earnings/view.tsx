"use client";

import { Download } from "lucide-react";
import { SplitBar } from "@/components/split";
import { Studio } from "@/components/studio";
import { Button, ButtonLink, Empty, say } from "@/components/ui";
import { sumSplits } from "@/lib/billing";
import { download, toCsv } from "@/lib/csv";
import { fullDate, moneyExact, monthName } from "@/lib/format";
import { useStore } from "@/lib/store";
import { earningsOf } from "@/lib/studio";

export function Earnings() {
  const s = useStore();
  return <Studio title="Earnings">{(c) => {
    const rows = earningsOf(s, c.id);
    if (!rows.length) return <Empty title="Nothing earned yet" action={<ButtonLink href="/studio/tiers">Set up your tiers</ButtonLink>}>When someone joins a paid tier, every penny is listed here.</Empty>;
    const total = sumSplits(rows.map((r) => r.split)), max = Math.max(...rows.map((r) => r.grossPence));
    const p = (n: number) => (n / 100).toFixed(2);
    return <div className="space-y-12">
      <section><h2 className="text-xl">Yours since {monthName(rows.at(-1)!.month)}</h2><p className="mt-1 mb-5 font-display text-6xl font-bold sm:text-7xl">{moneyExact(total.creator)}</p><SplitBar split={total} creatorLabel="You" /></section>
      <section><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-2xl">Month by month</h2><Button small look="line" onClick={() => { download("earnings.csv", toCsv([["month", "members paid", "refunds", "card costs", "running the site", "yours", "paid out"], ...rows.map((r) => [r.month.slice(0, 7), p(r.grossPence), p(r.refundsPence), p(r.split.processing), p(r.split.platform), p(r.split.creator), r.payoutDate?.slice(0, 10) ?? ""])])); say("Earnings downloaded"); }}><Download size={16} />Download CSV</Button></div>
        <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[46rem] text-left tabular-nums"><thead><tr className="border-b-2 border-line"><th scope="col" className="py-2">Month</th><th scope="col" className="w-1/4"><span className="sr-only">Chart</span></th><th scope="col" className="text-right">Members paid</th><th scope="col" className="text-right">Refunds</th><th scope="col" className="text-right">Costs</th><th scope="col" className="text-right">Yours</th><th scope="col" className="pl-6">Paid out</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.month} className="border-b-2 border-line"><th scope="row" className="py-4 pr-4 whitespace-nowrap">{monthName(r.month)}</th><td className="pr-4"><div aria-hidden className="flex h-6">{([["bg-pink", r.split.creator], ["bg-yellow", r.split.processing], ["bg-blue", r.split.platform]] as const).map(([k, v]) => <div key={k} className={k} style={{ width: `${(v / max) * 100}%` }} />)}</div></td><td className="text-right">{moneyExact(r.grossPence)}</td><td className="text-right">{r.refundsPence ? moneyExact(-r.refundsPence) : ""}</td><td className="text-right">{moneyExact(r.split.processing + r.split.platform)}</td><td className="text-right font-bold">{moneyExact(r.split.creator)}</td><td className="pl-6 whitespace-nowrap">{r.payoutDate ? fullDate(r.payoutDate) : "Not yet"}</td></tr>)}</tbody></table></div>
        <p className="mt-4 text-sm text-soft">Amounts leave out VAT, which is collected from fans and passed on separately.</p></section>
    </div>;
  }}</Studio>;
}
