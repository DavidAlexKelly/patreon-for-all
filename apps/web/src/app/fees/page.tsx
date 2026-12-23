import type { Metadata } from "next";
import { SplitBar } from "@/components/split";
import { ButtonLink } from "@/components/ui";
import { minPayoutPence, payoutDay, pricing } from "@app/shared/config";
import { priceFor, splitBill, splitCharge, sumSplits } from "@app/shared/billing";
import { money } from "@app/shared/format";

export const metadata: Metadata = { title: "Where the money goes" };
const pct = (n: number) => `${+(n * 100).toFixed(1)}%`;

export default function Fees() {
  return (
    <div className="wrap max-w-4xl py-12 sm:py-16">
      <h1 className="text-5xl sm:text-6xl">Where the money goes</h1>
      <p className="mt-5 max-w-2xl text-xl">Every payment splits three ways. These examples use a £5 a month membership and a standard UK card.</p>
      <div className="mt-12 space-y-12">
        {[
          ["One membership, paid monthly", splitCharge(500)],
          ["Two £5 memberships on one bill", sumSplits(splitBill([500, 500]))],
          ["One membership, paid yearly", splitCharge(priceFor(500, "year"))],
        ].map(([title, split]) => (
          <section key={title as string}><h2 className="mb-3 text-2xl">{title as string}</h2><SplitBar split={split as ReturnType<typeof splitCharge>} creatorLabel="Creator" /></section>
        ))}
      </div>
      <dl className="mt-16 space-y-8 text-lg">
        {[
          ["The creator", `Gets everything left after the two costs below. We pay it into their bank on the ${payoutDay}th of the next month, once it adds up to ${money(minPayoutPence)}. Smaller amounts wait, because each payout costs us about £2.`],
          ["Commissions", "One-off work splits the same way, with the same rates. We hold the payment until the person who asked approves the work."],
          ["Card costs", `Stripe charges ${pct(pricing.cardRate)} plus ${pricing.cardFixedPence}p for a UK card. That fixed ${pricing.cardFixedPence}p is why combined bills and yearly plans help creators.`],
          ["Running the site", `${pct(pricing.platformRate)} of the creator's price pays for hosting, support, moderation and a reserve. This rate is an example and hasn't been finally set.`],
          ["VAT", `Where it applies, we add ${pct(pricing.vatRate)} VAT at checkout and pass it on. You always see the full price before you pay.`],
        ].map(([t, d]) => <div key={t}><dt className="font-display text-2xl font-bold">{t}</dt><dd className="mt-1 max-w-2xl">{d}</dd></div>)}
      </dl>
      <div className="mt-12 flex flex-wrap gap-3"><ButtonLink href="/explore">Find a creator</ButtonLink><ButtonLink href="/studio/start" look="line">Become a creator</ButtonLink></div>
    </div>
  );
}
