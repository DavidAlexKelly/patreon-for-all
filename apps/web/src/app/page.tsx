import Link from "next/link";
import { HeroSplit } from "@/components/hero-split";
import { Print } from "@/components/print";
import { ButtonLink } from "@/components/ui";
import { moneyExact } from "@app/shared/format";
import { processingFee, withVat } from "@app/shared/billing";
import { publicSlice } from "@/lib/server";

export const dynamic = "force-dynamic";

export default async function Home() {
  const creators = (await publicSlice("explore"))?.creators?.slice(0, 6) ?? [];
  const apart = 3 * processingFee(withVat(400));
  const together = processingFee(withVat(1200));
  return (
    <>
      <section className="wrap pt-12 pb-16 sm:pt-20">
        <h1 className="max-w-4xl text-5xl sm:text-7xl lg:text-8xl">Pay the people who make the things you love</h1>
        <p className="mt-6 mb-10 max-w-2xl text-xl">Join a creator for a few pounds a month. Pink goes to them. We&apos;re run as a non-profit, so the blue part only covers what the site costs.</p>
        <HeroSplit />
        <div className="mt-10 flex flex-wrap gap-3"><ButtonLink href="/explore">Find a creator</ButtonLink><ButtonLink href="/studio/start" look="line">Become a creator</ButtonLink></div>
      </section>

      {creators.length > 0 && <section className="wrap py-10" aria-labelledby="creators">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3"><h2 id="creators" className="text-4xl">Making something this week</h2><Link href="/explore" className="font-bold text-blue underline underline-offset-4">See all creators</Link></div>
        <ul className="grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
          {creators.map((c) => (
            <li key={c.id}>
              <Link href={`/c/${c.slug}`} className="group block">
                <Print motif={c.motif} seed={c.slug} className="aspect-4/3 w-full rounded-ctl" />
                <h3 className="mt-3 text-2xl group-hover:underline">{c.name}</h3>
                <p className="mt-1 text-soft">{c.tagline}</p>
              </Link>
            </li>
          ))}
        </ul>
      </section>}

      <section className="mt-16 bg-wash py-16">
        <div className="wrap grid items-center gap-10 lg:grid-cols-2">
          <div>
            <h2 className="text-4xl">Support three people, get one bill</h2>
            <p className="mt-4 max-w-lg text-lg">Card companies charge a fixed fee every time you pay. We put all your memberships on one monthly bill, so that fee is paid once and creators keep the difference.</p>
          </div>
          <div className="mx-auto w-full max-w-sm bg-white p-6">
            <h3 className="text-xl">Three £4 memberships</h3>
            <dl className="mt-4 space-y-3">
              <div className="flex justify-between gap-4"><dt>Card costs, billed separately</dt><dd className="font-bold tabular-nums">{moneyExact(apart)}</dd></div>
              <div className="flex justify-between gap-4"><dt>Card costs on one bill</dt><dd className="font-bold tabular-nums">{moneyExact(together)}</dd></div>
              <div className="flex justify-between gap-4 bg-pink px-3 py-2 font-bold"><dt>Extra for the creators</dt><dd className="tabular-nums">{moneyExact(apart - together)}</dd></div>
            </dl>
          </div>
        </div>
      </section>

      <section className="wrap py-16">
        <h2 className="max-w-2xl text-4xl">If you make things, you stay in charge</h2>
        <dl className="mt-8 grid gap-x-12 gap-y-8 md:grid-cols-3">
          {[
            ["Leave whenever you like", "Download your member list and your earnings at any time. They're yours."],
            ["Bring everything at once", "Upload a hundred files together, then set titles, dates and access in one table."],
            ["See every penny", "Each payment shows what reached you, what the card company took and what ran the site."],
          ].map(([t, d]) => <div key={t}><dt className="font-display text-2xl font-bold">{t}</dt><dd className="mt-2 text-lg text-soft">{d}</dd></div>)}
        </dl>
      </section>
    </>
  );
}
