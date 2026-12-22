"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { BusyButton, Dialog, say } from "@/components/ui";
import { auth, failure, problem, providerName } from "@/lib/auth";
import { fullDate } from "@app/shared/format";
import type { User } from "@app/shared/types";
import { type Provider, changedAccount, useStore } from "@/lib/store";

interface Key { id: string; name?: string | null; createdAt?: Date | string | null }
interface Session { id: string; token: string; userAgent?: string | null; updatedAt: Date | string }
const device = (ua?: string | null) => {
  if (!ua) return "Unknown device";
  const on = /iPhone|iPad/.test(ua) ? "iPhone or iPad" : /Android/.test(ua) ? "Android" : /Mac OS/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  const using = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  return on ? `${using} on ${on}` : using;
};

/** Some changes need a recent sign-in, in case someone else is at this computer. */
export function SignInAgain({ tab }: { tab: string }) {
  const router = useRouter();
  return <><p>To protect your account, sign in again first. We&apos;ll bring you back here.</p><div className="mt-4"><BusyButton onClick={async () => { await auth.signOut(); router.push(`/signin?next=${encodeURIComponent(`/settings?tab=${tab}`)}`); await changedAccount(); }}>Sign in again</BusyButton></div></>;
}

export function Security({ v, failed }: { v: User; failed?: string }) {
  const { providers } = useStore();
  const [linked, setLinked] = useState<{ id: string; providerId: string }[]>([]), [again, setAgain] = useState(false);
  /** Shows what went wrong. Returns whether it worked. */
  const worked = (e: { code?: string; message?: string } | null | undefined, text?: string) => {
    if (e?.code === "SESSION_NOT_FRESH") setAgain(true); else if (e) say(text ?? problem(e)!);
    return !e;
  };
  const [keys, setKeys] = useState<Key[]>([]), [sessions, setSessions] = useState<Session[]>([]), [current, setCurrent] = useState("");
  const load = useCallback(async () => {
    const [k, s, c, a] = await Promise.all([auth.passkey.listUserPasskeys(), auth.listSessions(), auth.getSession(), auth.listAccounts()]);
    setLinked(a.data ?? []);
    setKeys(k.data ?? []);
    setSessions(s.data ?? []);
    setCurrent(c.data?.session.id ?? "");
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- state is only set after the requests finish
  useEffect(() => { void load(); }, [load]);
  return (
    <div className="space-y-12">
      <Dialog open={again} onClose={() => setAgain(false)} title="Is it still you?"><SignInAgain tab="security" /></Dialog>
      <section><h2 className="text-2xl">Ways to sign in</h2>
        {failed && <p role="alert" className="mt-3 rounded-ctl border-2 border-danger p-3 font-bold text-danger">{failure(failed)}</p>}
        <ul className="mt-3 divide-y-2 divide-line">
          <li className="py-3">Email link<span className="block text-sm break-all text-soft">Sent to {v.email}. This always works.</span></li>
          {(["google", "apple"] satisfies Provider[]).filter((p) => providers.includes(p) || linked.some((x) => x.providerId === p)).map((p) => { const have = linked.find((x) => x.providerId === p); return <li key={p} className="flex items-center justify-between py-3"><span>{providerName[p]}<span className="block text-sm text-soft">{have ? "Connected" : "Not connected"}</span></span>
            {have
              ? <BusyButton small look="quiet" aria-label={`Disconnect ${providerName[p]}`} onClick={async () => { const { error } = await auth.unlinkAccount({ accountId: have.id }); if (worked(error)) { await load(); say(`${providerName[p]} disconnected`); } }}>Disconnect</BusyButton>
              : <BusyButton small look="line" aria-label={`Connect ${providerName[p]}`} onClick={async () => { const { error } = await auth.linkSocial({ provider: p, callbackURL: "/settings?tab=security", errorCallbackURL: "/settings?tab=security" }); worked(error); }}>Connect</BusyButton>}</li>; })}
        </ul></section>
      <section><h2 className="text-2xl">Passkeys</h2><p className="mt-1 text-soft">Sign in with your fingerprint, face or screen lock.{v.role !== "fan" && " Your account handles other people's data and money, so please add one. It's the safest way in."}{v.role === "admin" && " The live site only opens the staff area after a passkey sign-in."}</p>
        <ul className="my-3 divide-y-2 divide-line">{keys.map((k) => <li key={k.id} className="flex items-center justify-between py-2"><span>{k.name || "Passkey"}{k.createdAt && <span className="block text-sm text-soft">Added {fullDate(k.createdAt)}</span>}</span><BusyButton small look="quiet" onClick={async () => { const { error } = await auth.passkey.deletePasskey({ id: k.id }); if (worked(error)) { await load(); say("Passkey removed"); } }}>Remove</BusyButton></li>)}</ul>
        <BusyButton look={v.role === "fan" || keys.length ? "line" : "main"} onClick={async () => { const r = await auth.passkey.addPasskey({ name: device(navigator.userAgent) }); if (worked(r?.error as { code?: string } | null, "That passkey wasn't added. Try again.")) { await load(); say("Passkey added"); } }}>Add a passkey</BusyButton></section>
      <section><h2 className="text-2xl">Where you&apos;re signed in</h2>
        <ul className="mt-3 divide-y-2 divide-line">{sessions.map((x) => <li key={x.id} className="flex items-center justify-between py-3"><span>{device(x.userAgent)}<span className="block text-sm text-soft">{x.id === current ? "This browser" : `Last used ${fullDate(x.updatedAt)}`}</span></span>{x.id !== current && <BusyButton small look="quiet" onClick={async () => { await auth.revokeSession({ token: x.token }); await load(); say("Signed out on that device"); }}>Sign out</BusyButton>}</li>)}</ul></section>
    </div>
  );
}

