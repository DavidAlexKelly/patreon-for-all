"use client";

import { Bell, Brush, Compass, House, LogOut, Mail, Search, Settings, ShieldCheck, Ticket, Wallpaper } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { site } from "@app/shared/config";
import { auth } from "@/lib/auth";
import { call, changedAccount, loadMe, useLive, useReady, useStore, useViewer } from "@/lib/store";
import { Button, ButtonLink, cx, say } from "./ui";
import { Face } from "./print";

export const Logo = () => (
  <span className="flex items-center gap-2.5 font-display text-2xl font-bold">
    <svg width="38" height="24" viewBox="0 0 38 24" aria-hidden>
      <circle cx="12" cy="12" r="12" fill="#ff7a9e" />
      <circle cx="26" cy="12" r="12" fill="#ffd042" />
      <path d="M19 2.25a12 12 0 0 1 0 19.5 12 12 0 0 1 0-19.5z" fill="#2b3fb8" />
    </svg>
    {site.name}
  </span>
);

const Count = ({ n }: { n: number }) =>
  n > 0 ? <span aria-hidden className="absolute top-1 right-0.5 grid min-w-5 place-items-center rounded-full bg-pink px-1 text-xs font-bold text-ink">{n}</span> : null;

export function Header() {
  const path = usePathname();
  const router = useRouter();
  const viewer = useViewer();
  const ready = useReady();
  const counts = useStore().unread;
  useEffect(() => void loadMe(), []);
  useLive();
  const link = (href: string, label: string) => (
    <Link href={href} aria-current={path.startsWith(href) ? "page" : undefined} className="rounded-ctl px-3 py-2.5 font-bold hover:bg-wash aria-[current=page]:text-blue">{label}</Link>
  );
  const closeMenu = () => document.getElementById("account-menu")?.hidePopover();
  const item = "flex min-h-11 items-center gap-3 rounded-ctl px-3 font-bold hover:bg-wash";
  return (
    <header className="border-b-2 border-line bg-white">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-white focus:p-3">Skip to content</a>
      <div className="wrap flex min-h-18 items-center gap-2">
        <Link href={viewer ? "/feed" : "/"} className="mr-auto md:mr-6"><Logo /></Link>
        <nav aria-label="Main" className="hidden flex-1 items-center gap-1 md:flex">
          {viewer && link("/feed", "Home")}
          {link("/explore", "Explore")}
          {viewer && link("/memberships", "Memberships")}
          {!viewer && link("/fees", "Where the money goes")}
        </nav>
        {!ready ? <div className="h-11 w-32" /> : !viewer ? (
          <>
            <ButtonLink href="/signin" look="quiet" small className="sm:min-h-11">Sign in</ButtonLink>
            <ButtonLink href="/signup" small className="sm:min-h-11">Join</ButtonLink>
          </>
        ) : (
          <>
            <Link href="/messages" aria-label={`Messages, ${counts.messages} unread`} className="relative hidden size-11 place-items-center rounded-ctl hover:bg-wash md:grid"><Mail /><Count n={counts.messages} /></Link>
            <Link href="/notifications" aria-label={`Notifications, ${counts.notices} unread`} className="relative grid size-11 place-items-center rounded-ctl hover:bg-wash"><Bell /><Count n={counts.notices} /></Link>
            {viewer.creatorId && <span className="ml-1 hidden sm:block"><ButtonLink href="/studio" look="line" small>Studio</ButtonLink></span>}
            <button type="button" popoverTarget="account-menu" aria-label="Your account" className="ml-1 rounded-full"><Face name={viewer.name} size={44} /></button>
            <div id="account-menu" popover="auto" className="inset-auto top-20 right-4 m-0 w-64 rounded-xl border-2 border-line bg-white p-2 text-ink">
              <p className="px-3 pt-2 font-bold">{viewer.name}</p>
              <p className="truncate px-3 pb-2 text-sm text-soft">{viewer.email}</p>
              <div onClick={closeMenu}>
                <Link className={item} href="/memberships"><Ticket size={20} />Memberships and bills</Link>
                <Link className={item} href="/commissions"><Brush size={20} />Commissions</Link>
                <Link className={item} href={viewer.creatorId ? "/studio" : "/studio/start"}><Wallpaper size={20} />{viewer.creatorId ? "Creator studio" : "Become a creator"}</Link>
                {viewer.role === "admin" && <Link className={item} href="/admin"><ShieldCheck size={20} />Staff area</Link>}
                <Link className={item} href="/settings"><Settings size={20} />Settings</Link>
                <button type="button" className={cx(item, "w-full")} onClick={async () => { await auth.signOut(); router.push("/"); await changedAccount(); }}><LogOut size={20} />Sign out</button>
              </div>
            </div>
          </>
        )}
      </div>
    </header>
  );
}

export function MobileNav() {
  const path = usePathname();
  const viewer = useViewer();
  const counts = useStore().unread;
  if (!viewer) return null;
  const items = [
    { href: "/feed", label: "Home", Icon: House, n: 0 },
    { href: "/explore", label: "Explore", Icon: Search, n: 0 },
    { href: "/messages", label: "Messages", Icon: Mail, n: counts.messages },
    { href: "/memberships", label: "Memberships", Icon: Ticket, n: 0 },
    viewer.creatorId ? { href: "/studio", label: "Studio", Icon: Wallpaper, n: 0 } : { href: "/fees", label: "About", Icon: Compass, n: 0 },
  ];
  return (
    <nav aria-label="Quick links" className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t-2 border-line bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
      {items.map(({ href, label, Icon, n }) => (
        <Link key={href} href={href} aria-current={path.startsWith(href) ? "page" : undefined} className="relative flex min-h-15 flex-col items-center justify-center gap-0.5 text-xs text-soft aria-[current=page]:font-bold aria-[current=page]:text-blue">
          <span className="relative"><Icon size={22} />{n > 0 && <span className="absolute -top-1 -right-2 size-3 rounded-full bg-pink" />}</span>{label}
        </Link>
      ))}
    </nav>
  );
}

export function Footer() {
  const router = useRouter();
  const s = useStore();
  const as = async (id: string, to: string) => {
    // Uses a real sign-in link, read from the development mailbox, so there's no secret way in to forget about.
    try { await call("GET", "s/creator/slow-kiln"); } catch { return say("Add the sample data first, with npm run seed"); }
    const email = `${id}@example.com`;
    await auth.signIn.magicLink({ email });
    const mail = (await call<{ recipient: string; body: string }[]>("GET", "dev/emails")).find((m) => m.recipient === email);
    const token = new URL(/http\S+/.exec(mail?.body ?? "")?.[0] ?? location.href).searchParams.get("token") ?? "";
    const { data } = await auth.magicLink.verify({ query: { token } });
    await changedAccount();
    if (data?.user) router.push(to); else say("That didn't work. Try again.");
  };
  const people = [["sam", "Fan", "/feed"], ["noor", "Creator", "/studio"], ["alex", "Staff", "/admin"]] as const;
  return (
    <footer className="mt-20 border-t-2 border-line pb-24 md:pb-0">
      {s.dev && <div className="bg-butter">
        <div className="wrap flex flex-wrap items-center gap-x-3 gap-y-2 py-4">
          <p className="mr-auto"><strong>Development mode.</strong> Payments are pretend. View the sample data as:</p>
          {people.map(([id, label, to]) => (
            <Button key={id} small look={s.viewer?.email === `${id}@example.com` ? "main" : "line"} onClick={() => void as(id, to)}>{label}</Button>
          ))}
        </div>
      </div>}
      <div className="wrap flex flex-wrap items-start gap-x-10 gap-y-6 py-10">
        <div className="mr-auto max-w-sm"><Logo /><p className="mt-3 text-soft">{site.description}</p></div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-x-10 gap-y-1">
          {[["/explore", "Explore creators"], ["/fees", "Where the money goes"], ["/studio/start", "Become a creator"], ["/legal/rules", "Content rules"], ["/legal/terms", "Terms"], ["/legal/privacy", "Privacy"]].map(([href, label]) => (
            <Link key={href} href={href} className="py-1.5 hover:underline">{label}</Link>
          ))}
        </nav>
      </div>
    </footer>
  );
}
