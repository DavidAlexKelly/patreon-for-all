import { moneyExact } from "@app/shared/format";
import type { Split } from "@app/shared/billing";
import { cx } from "@/lib/cx";

/** The bar that shows where a payment goes. Pink is always the creator. */
export function SplitBar({ split, big, creatorLabel = "Creator" }: { split: Split; big?: boolean; creatorLabel?: string }) {
  const total = split.creator + split.processing + split.platform;
  const parts = [
    { key: "creator", label: creatorLabel, pence: split.creator, box: "bg-pink", dot: "bg-pink" },
    { key: "processing", label: "Card costs", pence: split.processing, box: "bg-yellow", dot: "bg-yellow" },
    { key: "platform", label: "Running the site", pence: split.platform, box: "bg-blue", dot: "bg-blue" },
  ];
  return (
    <div>
      <div aria-hidden className={cx("flex overflow-hidden", big ? "h-28 rounded-xl sm:h-40" : "h-8 rounded-ctl")}>
        {parts.map((p) => (
          <div key={p.key} className={cx(p.box, "relative min-w-1 transition-[width] duration-200")} style={{ width: total ? `${(p.pence / total) * 100}%` : "33%" }}>
            {big && p.key === "creator" && (
              <span className="absolute inset-0 flex items-center px-5 font-display text-4xl font-bold text-ink sm:px-8 sm:text-7xl">{moneyExact(p.pence)}</span>
            )}
          </div>
        ))}
      </div>
      <dl className={cx("mt-3 flex flex-wrap gap-x-6 gap-y-1", big ? "text-lg" : "text-sm")}>
        {parts.map((p) => (
          <div key={p.key} className="flex items-center gap-2">
            <span aria-hidden className={cx("size-3 rounded-full", p.dot)} />
            <dt>{p.label}</dt>
            <dd className="font-bold tabular-nums">{moneyExact(p.pence)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
