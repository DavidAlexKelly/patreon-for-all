"use client";

import { KeyRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { auth, problem } from "@/lib/auth";
import { changedAccount, useStore } from "@/lib/store";
import { BusyButton, Button, Field, Input, useSubmit } from "./ui";

/** Only same-site paths are allowed, so a crafted link can't send people elsewhere. */
const local = (p?: string) => (p && /^\/(?![/\\])/.test(p) ? p : "/feed");
type Mode = "signin" | "signup" | "forgot" | "reset";

export function Auth({ mode, next, token, failed }: { mode: Mode; next?: string; token?: string; failed?: boolean }) {
  const router = useRouter(), { dev } = useStore();
  const [name, setName] = useState(""), [email, setEmail] = useState(""), [password, setPassword] = useState(""), [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(failed ? "That link has run out or been used. Ask for a new one." : null);
  const [sent, setSent] = useState(false), [second, setSecond] = useState(false), [backup, setBackup] = useState(false);
  const enter = async () => { await changedAccount(); router.push(local(next)); };

  const [busy, submit] = useSubmit(async () => {
    setError(null);
    if (second) {
      const { error: e } = backup ? await auth.twoFactor.verifyBackupCode({ code: code.trim() }) : await auth.twoFactor.verifyTotp({ code: code.replace(/\s/g, "") });
      return e ? setError(problem(e)) : enter();
    }
    if (mode === "signin") {
      const { data, error: e } = await auth.signIn.email({ email, password, callbackURL: local(next) });
      if (e) return e.code === "EMAIL_NOT_VERIFIED" ? setSent(true) : setError(problem(e));
      return data && "twoFactorRedirect" in data && data.twoFactorRedirect ? setSecond(true) : enter();
    }
    if (mode === "reset") {
      const { error: e } = await auth.resetPassword({ newPassword: password, token });
      return e ? setError(problem(e)) : router.push("/signin");
    }
    const { error: e } = mode === "signup" ? await auth.signUp.email({ name: name.trim(), email, password, callbackURL: local(next) }) : await auth.requestPasswordReset({ email, redirectTo: "/reset" });
    return e ? setError(problem(e)) : setSent(true);
  });

  const q = next ? `?next=${encodeURIComponent(local(next))}` : "";
  const title = second ? "Enter your code" : { signin: "Sign in", signup: "Create your account", forgot: "Reset your password", reset: "Choose a new password" }[mode];
  if (sent) return (
    <div className="wrap max-w-md py-16"><h1 className="text-4xl">Check your email</h1>
      <p className="mt-4 text-lg">{mode === "forgot" ? `If ${email} has an account, a reset link is on its way. It works for one hour.` : `We've sent a link to ${email}. Open it to confirm the address and sign in.`}</p>
      {dev && <p className="mt-4 rounded-ctl bg-butter p-3 text-sm">Development mode. No email is sent. <a className="font-bold underline" href="/api/dev/emails" target="_blank">Read it here</a>.</p>}
    </div>
  );
  return (
    <div className="wrap max-w-md py-16">
      <h1 className="text-4xl">{title}</h1>
      <form className="mt-8 space-y-5" onSubmit={submit}>
        {second ? <>
          <Field label={backup ? "Backup code" : "Code from your authenticator app"} error={error}>{(p) => <Input required autoFocus autoComplete="one-time-code" inputMode={backup ? "text" : "numeric"} value={code} onChange={(e) => setCode(e.target.value)} {...p} />}</Field>
          <Button look="quiet" small onClick={() => { setBackup(!backup); setCode(""); setError(null); }}>{backup ? "Use my authenticator app" : "Use a backup code"}</Button>
        </> : <>
          {mode === "signup" && <Field label="Your name" hint="Shown next to your comments.">{(p) => <Input required maxLength={60} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} {...p} />}</Field>}
          {mode !== "reset" && <Field label="Email" error={mode === "forgot" ? error : null}>{(p) => <Input type="email" required autoComplete={mode === "signin" ? "username webauthn" : "email"} value={email} onChange={(e) => { setEmail(e.target.value); setError(null); }} {...p} />}</Field>}
          {mode !== "forgot" && <Field label={mode === "reset" ? "New password" : "Password"} hint={mode === "signin" ? undefined : "At least 10 characters. Three or four random words work well."} error={error}>{(p) => <Input type="password" required minLength={mode === "signin" ? undefined : 10} maxLength={200} autoComplete={mode === "signin" ? "current-password" : "new-password"} value={password} onChange={(e) => { setPassword(e.target.value); setError(null); }} {...p} />}</Field>}
        </>}
        <Button type="submit" disabled={busy} className="w-full">{second ? "Sign in" : { signin: "Sign in", signup: "Create account", forgot: "Send reset link", reset: "Save password" }[mode]}</Button>
        {mode === "signin" && !second && <BusyButton look="line" className="w-full" onClick={async () => { const r = await auth.signIn.passkey(); if (r?.error) setError("That passkey didn't work. Try again, or use your password."); else await enter(); }}><KeyRound size={18} />Sign in with a passkey</BusyButton>}
      </form>
      {!second && <p className="mt-6">
        {mode === "signin" ? <><Link className="font-bold text-blue underline" href={`/signup${q}`}>Create an account</Link> or <Link className="font-bold text-blue underline" href="/forgot">reset your password</Link></> : <Link className="font-bold text-blue underline" href={`/signin${q}`}>Sign in instead</Link>}
      </p>}
    </div>
  );
}
