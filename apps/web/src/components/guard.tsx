"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import type { Creator, User } from "@/lib/types";
import { useReady, useStore, useViewer } from "@/lib/store";
import { ButtonLink, Empty } from "./ui";

/** Page guards. They guide people to the right place; the API enforces the rules. */
export const Waiting = () => <div className="wrap py-16" role="status"><span className="sr-only">Loading</span><div className="h-10 w-64 rounded-ctl bg-wash" /><div className="mt-6 h-64 rounded-xl bg-wash" /></div>;

export function SignedIn({ children }: { children: (viewer: User) => ReactNode }) {
  const viewer = useViewer();
  const ready = useReady();
  const path = usePathname();
  if (!ready) return <Waiting />;
  if (!viewer) return (
    <div className="wrap py-16"><Empty title="Sign in to see this page" action={<ButtonLink href={`/signin?next=${encodeURIComponent(path)}`}>Sign in</ButtonLink>} /></div>
  );
  return children(viewer);
}

export function CreatorOnly({ children }: { children: (creator: Creator, viewer: User) => ReactNode }) {
  const s = useStore();
  return (
    <SignedIn>{(viewer) => {
      const c = s.creators.find((x) => x.id === viewer.creatorId);
      return c ? children(c, viewer) : (
        <div className="wrap py-16"><Empty title="You don't have a creator page yet" action={<ButtonLink href="/studio/start">Become a creator</ButtonLink>}>Set one up in about a minute. You can change everything later.</Empty></div>
      );
    }}</SignedIn>
  );
}

export function StaffOnly({ children }: { children: (viewer: User) => ReactNode }) {
  return <SignedIn>{(v) => v.role === "admin" ? children(v) : <div className="wrap py-16"><Empty title="This area is for staff" action={<ButtonLink href="/feed">Go to your home page</ButtonLink>} /></div>}</SignedIn>;
}
