"use client";

import { SignedIn } from "@/components/guard";
import { OrderList, isLive } from "@/components/order";
import { ButtonLink, Empty } from "@/components/ui";
import { useStore } from "@/lib/store";

export function MyCommissions() {
  const s = useStore();
  return <SignedIn load="orders">{(v) => {
    const mine = s.orders.filter((o) => o.userId === v.id).sort((a, b) => b.changedAt.localeCompare(a.changedAt)), now = mine.filter(isLive), old = mine.filter((o) => !isLive(o));
    const who = (o: (typeof mine)[number]) => `From ${s.creators.find((c) => c.id === o.creatorId)?.name ?? "a closed page"}`;
    return (
      <div className="wrap max-w-4xl py-10">
        <h1 className="text-5xl">Commissions</h1>
        <p className="mt-3 text-lg">Work you&apos;ve asked creators to make for you.</p>
        <div className="mt-8 space-y-12">
          {now.length ? <OrderList orders={now} creator={false} who={who} /> : <Empty title="Nothing on the go" action={<ButtonLink href="/explore">Find a creator</ButtonLink>}>If a creator takes commissions, you&apos;ll see a Commissions tab on their page.</Empty>}
          {old.length > 0 && <section><h2 className="mb-3 text-2xl">Finished and closed</h2><OrderList orders={old} creator={false} who={who} /></section>}
          {v.creatorId && <p>Looking for work people have asked you for? <ButtonLink look="quiet" small href="/studio/commissions">Go to your studio</ButtonLink></p>}
        </div>
      </div>
    );
  }}</SignedIn>;
}
