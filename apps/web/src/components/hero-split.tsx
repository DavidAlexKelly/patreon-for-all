"use client";

import { useState } from "react";
import { priceFor, splitCharge } from "@app/shared/billing";
import { money } from "@app/shared/format";
import type { Interval } from "@app/shared/types";
import { SplitBar } from "./split";
import { cx } from "./ui";

export function HeroSplit() {
  const [pounds, setPounds] = useState(5);
  const [interval, setInterval] = useState<Interval>("month");
  const price = priceFor(pounds * 100, interval);
  return (
    <div>
      <SplitBar big split={splitCharge(price)} creatorLabel="To the creator" />
      <div className="mt-8 grid items-end gap-x-10 gap-y-4 md:grid-cols-[1fr_auto]">
        <div>
          <label htmlFor="price" className="flex justify-between text-lg"><span>Membership price</span><strong>{money(pounds * 100)} a month</strong></label>
          <input id="price" type="range" min={1} max={30} value={pounds} onChange={(e) => setPounds(+e.target.value)} className="range" aria-valuetext={`${money(pounds * 100)} a month`} />
        </div>
        <div role="group" aria-label="How often the fan pays" className="flex rounded-ctl border-2 border-blue">
          {([["month", "Paid monthly"], ["year", "Paid yearly"]] as const).map(([v, label]) => (
            <button key={v} type="button" aria-pressed={interval === v} onClick={() => setInterval(v)} className={cx("min-h-11 px-4 font-bold", interval === v ? "bg-blue text-white" : "text-blue hover:bg-wash")}>{label}</button>
          ))}
        </div>
      </div>
    </div>
  );
}
