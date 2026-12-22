"use client";

import { KeyRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { actions } from "@/lib/store";
import { Button, Field, Input } from "./ui";

/** Only same-site paths are allowed, so a crafted link can't send people elsewhere. */
const local = (p?: string) => (p && /^\/(?![/\\])/.test(p) ? p : "/feed");

export function Auth({ mode, next }: { mode: "signin" | "signup" | "forgot"; next?: string }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const q = next ? `?next=${encodeURIComponent(local(next))}` : "";
  const title = { signin: "Sign in", signup: "Create your account", forgot: "Reset your password" }[mode];
  if (sent) return <div className="wrap max-w-md py-16"><h1 className="text-4xl">Check your email</h1><p className="mt-4 text-lg">If {email} has an account, a reset link is on its way. It works for one hour.</p><p className="mt-4 rounded-ctl bg-butter p-3 text-sm">Demo only. No email was sent.</p></div>;
  return (
    <div className="wrap max-w-md py-16">
      <h1 className="text-4xl">{title}</h1>
      <form className="mt-8 space-y-5" onSubmit={(e) => {
        e.preventDefault();
        if (mode === "forgot") return setSent(true);
        const problem = mode === "signin" ? actions.signIn(email) : actions.signUp(name, email);
        if (problem) setError(problem); else router.push(local(next));
      }}>
        {mode === "signup" && <Field label="Your name" hint="Shown next to your comments.">{(p) => <Input required maxLength={60} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} {...p} />}</Field>}
        <Field label="Email" error={error}>{(p) => <Input type="email" required autoComplete="email" value={email} onChange={(e) => { setEmail(e.target.value); setError(null); }} {...p} />}</Field>
        {mode !== "forgot" && <p className="rounded-ctl bg-butter p-3 text-sm">Demo only, so there&apos;s no password.{mode === "signin" && <> Try <strong>sam@example.com</strong>, or use the buttons at the bottom of the page.</>}</p>}
        <Button type="submit" className="w-full">{{ signin: "Sign in", signup: "Create account", forgot: "Send reset link" }[mode]}</Button>
        {mode === "signin" && <Button look="line" className="w-full" onClick={() => { actions.signInAs("sam"); router.push(local(next)); }}><KeyRound size={18} />Sign in with a passkey</Button>}
      </form>
      <p className="mt-6">
        {mode === "signin" ? <><Link className="font-bold text-blue underline" href={`/signup${q}`}>Create an account</Link> or <Link className="font-bold text-blue underline" href="/forgot">reset your password</Link></> : <Link className="font-bold text-blue underline" href={`/signin${q}`}>Sign in instead</Link>}
      </p>
    </div>
  );
}
