"use client";

import { KeyRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { site } from "@app/shared/config";
import { auth, failure, problem, providerName } from "@/lib/auth";
import { changedAccount, useStore } from "@/lib/store";
import { BusyButton, Button, ButtonLink, Field, Input, useSubmit } from "./ui";

/** Only same-site paths are allowed, so a crafted link can't send people elsewhere. */
const local = (p?: string) => (p && /^\/(?![/\\])/.test(p) ? p : "/feed");
const Alert = ({ children }: { children: React.ReactNode }) => <p role="alert" className="mt-6 rounded-ctl border-2 border-danger p-3 font-bold text-danger">{children}</p>;

/** Signing in and joining are the same steps. An account is made the first time someone comes in. */
export function Auth({ joining, next, failed }: { joining: boolean; next?: string; failed?: string }) {
  const router = useRouter(), { dev, providers } = useStore(), to = local(next);
  const [email, setEmail] = useState(""), [error, setError] = useState<string | null>(null), [sent, setSent] = useState(false);
  const [top, setTop] = useState(failure(failed));
  const q = next ? `?next=${encodeURIComponent(to)}` : "";

  const [busy, submit] = useSubmit(async () => {
    setError(null); setTop(null);
    const { error: e } = await auth.signIn.magicLink({ email: email.trim(), callbackURL: to });
    return e ? setError(problem(e)) : setSent(true);
  });

  if (sent) return (
    <div className="wrap max-w-md py-16"><h1 className="text-4xl">Check your email</h1>
      <p className="mt-4 text-lg">We&apos;ve sent a link to {email.trim()}. Open it to {joining ? "finish joining" : "sign in"}. It works once, for 15 minutes.</p>
      {dev && <p className="mt-4 rounded-ctl bg-butter p-3 text-sm">Development mode. No email is sent. <a className="font-bold underline" href="/api/dev/emails" target="_blank">Read it here</a>.</p>}
      <div className="mt-6"><Button look="line" onClick={() => setSent(false)}>Send it again or change the email</Button></div>
    </div>
  );
  return (
    <div className="wrap max-w-md py-16">
      <h1 className="text-4xl">{joining ? `Join ${site.name}` : "Sign in"}</h1>
      <p className="mt-3 text-soft">There&apos;s no password to remember.</p>
      {top && <Alert>{top}</Alert>}
      {providers.length > 0 && <>
        <div className="mt-8 space-y-3">{providers.map((p) => (
          <BusyButton key={p} look="line" className="w-full" onClick={async () => {
            setTop(null);
            const { error: e } = await auth.signIn.social({ provider: p, callbackURL: to, errorCallbackURL: `/signin${q}` });
            if (e) setTop(problem(e));
          }}>Continue with {providerName[p]}</BusyButton>
        ))}</div>
        <p className="mt-6 flex items-center gap-3 text-soft before:h-0.5 before:flex-1 before:bg-line after:h-0.5 after:flex-1 after:bg-line">or</p>
      </>}
      <form className={providers.length ? "mt-4 space-y-5" : "mt-8 space-y-5"} onSubmit={submit}>
        <Field label="Email" error={error}>{(p) => <Input type="email" required autoComplete="email" value={email} onChange={(e) => { setEmail(e.target.value); setError(null); }} {...p} />}</Field>
        <Button type="submit" disabled={busy} className="w-full">Email me a link</Button>
      </form>
      {!joining && <div className="mt-3"><BusyButton look="line" className="w-full" onClick={async () => {
        setTop(null);
        const r = await auth.signIn.passkey();
        if (r?.error) return setTop((r.error as { code?: string }).code === "SUSPENDED" ? failure("SUSPENDED") : "That passkey didn't work. Try again, or use an email link.");
        await changedAccount();
        router.push(to);
      }}><KeyRound size={18} />Sign in with a passkey</BusyButton></div>}
      <p className="mt-6">{joining
        ? <>Already joined? <Link className="font-bold text-blue underline" href={`/signin${q}`}>Sign in</Link></>
        : <>New here? The same steps make your account.</>}</p>
    </div>
  );
}

/** Where the email's link lands. The button matters: mail scanners open links, but they don't press buttons. */
export function UseLink({ token, next }: { token: string; next?: string }) {
  const router = useRouter(), to = local(next);
  const [error, setError] = useState(token ? null : failure("INVALID_TOKEN"));
  return (
    <div className="wrap max-w-md py-16"><h1 className="text-4xl">{error ? "You're not signed in" : "Nearly there"}</h1>
      {error ? <><Alert>{error}</Alert><div className="mt-6"><ButtonLink href={`/signin?next=${encodeURIComponent(to)}`}>Get a new link</ButtonLink></div></> : <>
        <p className="mt-4 text-lg">Press the button to sign in on this device.</p>
        <div className="mt-6"><BusyButton className="w-full" onClick={async () => {
          const { data, error: e } = await auth.magicLink.verify({ query: { token } });
          if (e?.code) return setError(problem(e));
          if (!data?.user) return setError(e ? "The site isn't responding. Try again in a minute." : failure("INVALID_TOKEN"));
          await changedAccount();
          router.replace(to);
        }}>Sign in</BusyButton></div></>}
    </div>
  );
}
