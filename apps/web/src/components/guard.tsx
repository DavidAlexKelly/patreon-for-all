"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import type { Creator, User } from "@app/shared/types";
import { useSlice, useStore } from "@/lib/store";
import { BusyButton, ButtonLink, Empty } from "./ui";

/** Page guards. They guide people to the right place. The server enforces the rules. */
export const Waiting = () => <div className="wrap py-16" role="status"><span className="sr-only">Loading</span><div className="h-10 w-64 rounded-ctl bg-wash" /><div className="mt-6 h-64 rounded-xl bg-wash" /></div>;

type Loaded = Pick<ReturnType<typeof useSlice>, "status" | "message" | "retry">;
/** What to show while a page's data is on its way or has failed. Null means it's ready. */
export function notReady({ status, message, retry }: Loaded) {
  if (status === "ok") return null;
  if (status === "loading") return <Waiting />;
  if (status === "missing") return <div className="wrap py-16"><Empty title="We can't find that page" action={<ButtonLink href="/explore">Explore creators</ButtonLink>}>The link may be old, or it may have been taken down.</Empty></div>;
  if (status === "denied") return <div className="wrap py-16"><Empty title="You can't open this page" action={<ButtonLink href="/feed">Go to your home page</ButtonLink>}>{message}</Empty></div>;
  return <div className="wrap py-16"><Empty title="This page didn't load" action={<BusyButton onClick={retry}>Try again</BusyButton>}>{message}</Empty></div>;
}

function Load({ of, children }: { of: string; children: () => ReactNode }) {
  return notReady(useSlice(of)) ?? children();
}

export function SignedIn({ load, children }: { load?: string; children: (viewer: User) => ReactNode }) {
  const s = useStore(), path = usePathname(), v = s.viewer;
  if (!s.ready) return <Waiting />;
  if (!v) return <div className="wrap py-16"><Empty title="Sign in to see this page" action={<ButtonLink href={`/signin?next=${encodeURIComponent(path)}`}>Sign in</ButtonLink>} /></div>;
  return load ? <Load of={load}>{() => children(v)}</Load> : children(v);
}

export function CreatorOnly({ children }: { children: (creator: Creator, viewer: User) => ReactNode }) {
  const s = useStore();
  return (
    <SignedIn>{(v) => v.creatorId ? (
      <Load of="studio">{() => { const c = s.creators.find((x) => x.id === v.creatorId); return c ? children(c, v) : <Waiting />; }}</Load>
    ) : <div className="wrap py-16"><Empty title="You don't have a creator page yet" action={<ButtonLink href="/studio/start">Become a creator</ButtonLink>}>Set one up in about a minute. You can change everything later.</Empty></div>}</SignedIn>
  );
}

export function StaffOnly({ children }: { children: (viewer: User) => ReactNode }) {
  return <SignedIn load="admin">{children}</SignedIn>;
}
