"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { Studio } from "@/components/studio";
import { Button, ButtonLink, Empty, Input, Select, Tag, say } from "@/components/ui";
import { download, toCsv } from "@/lib/csv";
import { fullDate, intervalName, moneyExact, plural } from "@/lib/format";
import { useStore } from "@/lib/store";
import { membersOf } from "@/lib/studio";

const statusName = { active: "Active", past_due: "Payment failed", ending: "Ending or paused", free: "Free" };
export function Members() {
  const s = useStore();
  const [q, setQ] = useState(""), [tier, setTier] = useState(""), [status, setStatus] = useState(""), [sort, setSort] = useState("joined");
  return <Studio title="Members">{(c) => {
    const tiers = s.tiers.filter((t) => t.creatorId === c.id), all = membersOf(s, c.id);
    const tierName = (id: string | null) => tiers.find((t) => t.id === id)?.name ?? "Free";
    const list = all.filter((m) => `${m.name} ${m.email}`.toLowerCase().includes(q.toLowerCase()) && (!tier || (tier === "free" ? !m.tierId : m.tierId === tier)) && (!status || m.status === status))
      .sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name) : sort === "total" ? b.totalPence - a.totalPence : b.joined.localeCompare(a.joined)));
    if (!all.length) return <Empty title="No members yet" action={<ButtonLink href={`/c/${c.slug}`}>See your page</ButtonLink>}>Share your page to find your first. If you&apos;re moving from Patreon, you can bring your list with you.</Empty>;
    return <>
      <div className="flex flex-wrap gap-3">
        <Input type="search" aria-label="Search members" placeholder="Name or email" className="max-w-60" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select aria-label="Tier" className="max-w-44" value={tier} onChange={(e) => setTier(e.target.value)}><option value="">Every tier</option>{tiers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}<option value="free">Free</option></Select>
        <Select aria-label="Status" className="max-w-44" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Every status</option>{Object.entries(statusName).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Select aria-label="Sort by" className="max-w-44" value={sort} onChange={(e) => setSort(e.target.value)}><option value="joined">Newest first</option><option value="name">Name</option><option value="total">Most paid</option></Select>
      </div>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3"><p role="status">{plural(list.length, "member")}</p><Button small look="line" onClick={() => { download("members.csv", toCsv([["name", "email", "tier", "billing", "status", "joined", "total paid"], ...list.map((m) => [m.name, m.email, tierName(m.tierId), m.interval ? intervalName[m.interval] : "", statusName[m.status], m.joined.slice(0, 10), (m.totalPence / 100).toFixed(2)])])); say("Member list downloaded"); }}><Download size={16} />Download CSV</Button></div>
      <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[44rem] text-left"><thead><tr className="border-b-2 border-line"><th scope="col" className="py-2">Name</th><th scope="col">Tier</th><th scope="col">Pays</th><th scope="col">Joined</th><th scope="col" className="text-right">Total paid</th></tr></thead>
        <tbody>{list.map((m) => <tr key={m.id} className="border-b-2 border-line"><th scope="row" className="py-3 pr-4">{m.name}<span className="block text-sm font-normal text-soft">{m.email}</span></th><td className="pr-4">{tierName(m.tierId)} {m.status !== "active" && m.status !== "free" && <Tag tone={m.status === "past_due" ? "danger" : "yellow"}>{statusName[m.status]}</Tag>}</td><td className="pr-4">{m.interval ? intervalName[m.interval] : ""}</td><td className="pr-4 whitespace-nowrap">{fullDate(m.joined)}</td><td className="text-right tabular-nums">{moneyExact(m.totalPence)}</td></tr>)}</tbody></table></div>
      {!list.length && <p className="py-8 text-center text-soft">Nobody matches those filters.</p>}
    </>;
  }}</Studio>;
}
