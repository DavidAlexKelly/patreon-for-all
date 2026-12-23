"use client";

import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { accessCode, accessFrom } from "@/lib/access-code";
import type { Access, Creator, Tier } from "@app/shared/types";
import { CreatorOnly } from "./guard";
import { CreatorFace } from "./print";
import { Check, Choice, Select, cx } from "./ui";

const nav = [["/studio", "Overview"], ["/studio/posts", "Posts"], ["/studio/upload", "Bulk upload"], ["/studio/collections", "Collections"], ["/studio/tiers", "Tiers"], ["/studio/commissions", "Commissions"], ["/studio/members", "Members"], ["/studio/earnings", "Earnings"], ["/studio/page", "Your page"], ["/studio/settings", "Settings"], ["/studio/import", "Move from Patreon"]];

export function Studio({ title, action, children }: { title: string; action?: ReactNode; children: (c: Creator) => ReactNode }) {
  const path = usePathname();
  return <CreatorOnly>{(c) => (
    <div className="wrap grid gap-x-12 py-6 lg:grid-cols-[13rem_1fr] lg:py-10">
      <div className="min-w-0">
        <Link href={`/c/${c.slug}`} className="mb-4 flex items-center gap-3 font-bold hover:underline"><CreatorFace motif={c.motif} slug={c.slug} size={44} /><span className="min-w-0"><span className="block truncate">{c.name}</span><span className="flex items-center gap-1 text-sm font-normal text-soft">View page <ExternalLink size={13} aria-hidden /></span></span></Link>
        <nav aria-label="Studio" className="mb-6 flex gap-1 overflow-x-auto lg:flex-col">
          {nav.map(([href, label]) => {
            const on = href === "/studio" ? path === href : path.startsWith(href);
            return <Link key={href} href={href} aria-current={on ? "page" : undefined} className={cx("flex min-h-11 shrink-0 items-center rounded-ctl px-3 font-bold", on ? "bg-blue text-white" : "hover:bg-wash")}>{label}</Link>;
          })}
        </nav>
      </div>
      <div className="min-w-0">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-3"><h1 className="text-4xl sm:text-5xl">{title}</h1><div className="flex flex-wrap gap-2">{action}</div></div>
        {children(c)}
      </div>
    </div>
  )}</CreatorOnly>;
}

export function AccessSelect({ value, onChange, tiers, label, blank }: { value: Access | null; onChange: (a: Access) => void; tiers: Tier[]; label: string; blank?: string }) {
  const code = value ? accessCode(value) : "";
  return (
    <Select aria-label={label} value={code} onChange={(e) => e.target.value && onChange(accessFrom(e.target.value))}>
      {blank && <option value="">{blank}</option>}
      {code === "several" && <option value="several" disabled>Several tiers</option>}
      <option value="public">Public</option><option value="free">Free members</option><option value="paid">All paid members</option>
      {tiers.map((t) => <option key={t.id} value={`tier:${t.id}`}>{t.name} only</option>)}
    </Select>
  );
}

export function AccessPicker({ value, onChange, tiers }: { value: Access; onChange: (a: Access) => void; tiers: Tier[] }) {
  const ids = value.type === "tiers" ? value.tierIds : [];
  return (
    <fieldset className="space-y-2"><legend className="mb-2 font-bold">Who can open it</legend>
      <Choice name="access" label="Everyone" detail="Public, no account needed" checked={value.type === "public"} onChange={() => onChange({ type: "public" })} />
      <Choice name="access" label="Free members" detail="Anyone who has joined you" checked={value.type === "free"} onChange={() => onChange({ type: "free" })} />
      <Choice name="access" label="All paid members" checked={value.type === "paid"} onChange={() => onChange({ type: "paid" })} />
      {tiers.length > 0 && <Choice name="access" label="Chosen tiers" checked={value.type === "tiers"} onChange={() => onChange({ type: "tiers", tierIds: tiers.map((t) => t.id) })} />}
      {value.type === "tiers" && <div className="pl-4">{tiers.map((t) => <Check key={t.id} label={t.name} checked={ids.includes(t.id)} onChange={(e) => onChange({ type: "tiers", tierIds: e.target.checked ? [...ids, t.id] : ids.filter((x) => x !== t.id) })} />)}{!ids.length && <p role="alert" className="text-sm font-bold text-danger">Choose at least one tier.</p>}</div>}
    </fieldset>
  );
}
