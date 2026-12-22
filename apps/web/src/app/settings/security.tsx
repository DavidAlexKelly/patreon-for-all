"use client";

import { toString as qr } from "qrcode";
import { useCallback, useEffect, useState } from "react";
import { BusyButton, Button, Dialog, Field, Input, say, useSubmit } from "@/components/ui";
import { auth, problem } from "@/lib/auth";
import { fullDate } from "@app/shared/format";
import type { User } from "@app/shared/types";
import { loadMe } from "@/lib/store";

interface Key { id: string; name?: string | null; createdAt?: Date | string | null }
interface Session { id: string; token: string; userAgent?: string | null; updatedAt: Date | string }
const device = (ua?: string | null) => {
  if (!ua) return "Unknown device";
  const on = /iPhone|iPad/.test(ua) ? "iPhone or iPad" : /Android/.test(ua) ? "Android" : /Mac OS/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  const using = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  return on ? `${using} on ${on}` : using;
};

export function Security({ v }: { v: User }) {
  const [keys, setKeys] = useState<Key[]>([]), [sessions, setSessions] = useState<Session[]>([]), [current, setCurrent] = useState("");
  const load = useCallback(async () => {
    const [k, s, c] = await Promise.all([auth.passkey.listUserPasskeys(), auth.listSessions(), auth.getSession()]);
    setKeys(k.data ?? []);
    setSessions(s.data ?? []);
    setCurrent(c.data?.session.id ?? "");
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- state is only set after the requests finish
  useEffect(() => { void load(); }, [load]);
  return (
    <div className="space-y-12">
      <ChangePassword />
      <TwoStep v={v} />
      <section><h2 className="text-2xl">Passkeys</h2><p className="mt-1 text-soft">Sign in with your fingerprint, face or screen lock.</p>
        <ul className="my-3 divide-y-2 divide-line">{keys.map((k) => <li key={k.id} className="flex items-center justify-between py-2"><span>{k.name || "Passkey"}{k.createdAt && <span className="block text-sm text-soft">Added {fullDate(k.createdAt)}</span>}</span><BusyButton small look="quiet" onClick={async () => { await auth.passkey.deletePasskey({ id: k.id }); await load(); say("Passkey removed"); }}>Remove</BusyButton></li>)}</ul>
        <BusyButton look="line" onClick={async () => { const r = await auth.passkey.addPasskey({ name: device(navigator.userAgent) }); if (r?.error) say("That passkey wasn't added. Try again."); else { await load(); say("Passkey added"); } }}>Add a passkey</BusyButton></section>
      <section><h2 className="text-2xl">Where you&apos;re signed in</h2>
        <ul className="mt-3 divide-y-2 divide-line">{sessions.map((x) => <li key={x.id} className="flex items-center justify-between py-3"><span>{device(x.userAgent)}<span className="block text-sm text-soft">{x.id === current ? "This browser" : `Last used ${fullDate(x.updatedAt)}`}</span></span>{x.id !== current && <BusyButton small look="quiet" onClick={async () => { await auth.revokeSession({ token: x.token }); await load(); say("Signed out on that device"); }}>Sign out</BusyButton>}</li>)}</ul></section>
    </div>
  );
}

function ChangePassword() {
  const [now, setNow] = useState(""), [next, setNext] = useState(""), [error, setError] = useState<string | null>(null);
  const [busy, submit] = useSubmit(async () => {
    const { error: e } = await auth.changePassword({ currentPassword: now, newPassword: next, revokeOtherSessions: true });
    if (e) return setError(problem(e));
    setNow(""); setNext(""); setError(null);
    say("Password changed. Other devices are signed out.");
  });
  return <section><h2 className="mb-4 text-2xl">Password</h2><form className="space-y-4" onSubmit={submit}>
    <Field label="Current password" error={error}>{(p) => <Input type="password" required autoComplete="current-password" value={now} onChange={(e) => { setNow(e.target.value); setError(null); }} {...p} />}</Field>
    <Field label="New password" hint="At least 10 characters.">{(p) => <Input type="password" required minLength={10} maxLength={200} autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} {...p} />}</Field>
    <Button type="submit" look="line" disabled={busy}>Change password</Button>
  </form></section>;
}

function TwoStep({ v }: { v: User }) {
  const [open, setOpen] = useState(false), [password, setPassword] = useState(""), [code, setCode] = useState(""), [error, setError] = useState<string | null>(null);
  const [setup, setSetup] = useState<{ picture: string; secret: string; codes: string[] } | null>(null), [done, setDone] = useState(false);
  const close = () => { setOpen(false); setPassword(""); setCode(""); setError(null); setSetup(null); setDone(false); };
  const [busy, submit] = useSubmit(async () => {
    setError(null);
    if (v.twoFactor && !done) {
      const { error: e } = await auth.twoFactor.disable({ password });
      if (e) return setError(problem(e));
      await loadMe();
      close();
      return say("Two-step sign-in is off");
    }
    if (!setup) {
      const { data, error: e } = await auth.twoFactor.enable({ password });
      if (e || !data) return setError(problem(e));
      const uri = (data as { totpURI: string }).totpURI, codes = (data as { backupCodes: string[] }).backupCodes;
      return setSetup({ picture: `data:image/svg+xml;utf8,${encodeURIComponent(await qr(uri, { type: "svg", margin: 1 }))}`, secret: new URL(uri).searchParams.get("secret") ?? "", codes });
    }
    const { error: e } = await auth.twoFactor.verifyTotp({ code: code.replace(/\s/g, "") });
    if (e) return setError(problem(e));
    setDone(true);
    await loadMe();
  });
  return <section><h2 className="text-2xl">Two-step sign-in</h2><p className="mt-1 mb-4 text-soft">{v.twoFactor ? "It's on. We ask for a code from your authenticator app when you sign in with your password." : `Ask for a code from an authenticator app as well as your password.${v.role === "fan" ? "" : " Your account handles other people's data and money, so please turn this on."}`}</p>
    <Button look={v.twoFactor || v.role === "fan" ? "line" : "main"} onClick={() => setOpen(true)}>{v.twoFactor ? "Turn off" : "Turn on"}</Button>
    <Dialog open={open} onClose={close} title={done ? "Save your backup codes" : v.twoFactor ? "Turn off two-step sign-in?" : "Turn on two-step sign-in"}>
      {done && setup ? <><p>If you lose your phone, each of these codes lets you in once. Keep them somewhere safe. We can&apos;t show them again.</p><ul className="my-4 grid grid-cols-2 gap-2 rounded-ctl bg-wash p-4 font-bold tabular-nums">{setup.codes.map((c) => <li key={c}>{c}</li>)}</ul><Button onClick={close}>I&apos;ve saved them</Button></> : (
        <form className="space-y-4" onSubmit={submit}>
          {!setup ? <Field label="Your password" error={error}>{(p) => <Input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} {...p} />}</Field> : <>
            <p>Scan this with an authenticator app, such as your phone&apos;s password manager.</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={setup.picture} alt="Code to scan with an authenticator app" className="mx-auto size-48" />
            <p className="text-sm">Can&apos;t scan it? Type this key instead: <strong className="break-all">{setup.secret}</strong></p>
            <Field label="Code from the app" error={error}>{(p) => <Input required inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} {...p} />}</Field>
          </>}
          <Button type="submit" look={v.twoFactor ? "danger" : "main"} disabled={busy}>{v.twoFactor ? "Turn off" : setup ? "Turn on" : "Continue"}</Button>
        </form>
      )}
    </Dialog></section>;
}
