import Link from "next/link";
import type { Order } from "@app/shared/types";
import { withVat } from "@app/shared/billing";
import { fullDate, moneyExact } from "@app/shared/format";
import { Tag } from "./ui";

/** What each step is called, depending on who's looking. */
export function orderStatus(o: Order, creator: boolean): { text: string; tone: "blue" | "pink" | "yellow" | "danger" } {
  if (o.disputed) return { text: "With the bank", tone: "yellow" };
  switch (o.status) {
    case "requested": return creator ? { text: "Needs your answer", tone: "pink" } : { text: "Waiting for an answer", tone: "blue" };
    case "quoted": return creator ? { text: "Waiting for payment", tone: "blue" } : { text: "Ready to pay", tone: "pink" };
    case "paid": return creator ? { text: o.changesUsed ? "Changes to make" : "In progress", tone: "pink" } : { text: o.changesUsed ? "Changes being made" : "In progress", tone: "blue" };
    case "delivered": return creator ? { text: "Waiting for approval", tone: "blue" } : { text: "Ready to look at", tone: "pink" };
    case "problem": return { text: "With staff", tone: "yellow" };
    case "done": return { text: "Finished", tone: "blue" };
    case "cancelled": return { text: "Cancelled", tone: "yellow" };
    case "closed": return { text: "Closed", tone: "yellow" };
  }
}
const live = ["requested", "quoted", "paid", "delivered", "problem"];
export const isLive = (o: Order) => live.includes(o.status);

export function OrderList({ orders, creator, who }: { orders: Order[]; creator: boolean; who: (o: Order) => string }) {
  return (
    <ul className="divide-y-2 divide-line border-y-2 border-line">{orders.map((o) => {
      const s = orderStatus(o, creator);
      return <li key={o.id}><Link href={`/commissions/${o.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-2 py-4 hover:bg-wash">
        <span className="mr-auto min-w-0"><strong className="block font-display text-xl">{o.title}</strong><span className="text-soft">{who(o)}{o.status === "paid" && o.dueAt ? `. Due ${fullDate(o.dueAt)}` : ""}</span></span>
        <Tag tone={s.tone}>{s.text}</Tag><span className="tabular-nums">{moneyExact(creator ? o.pricePence : withVat(o.pricePence))}</span>
      </Link></li>;
    })}</ul>
  );
}
