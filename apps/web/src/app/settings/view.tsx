"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { SignedIn } from "@/components/guard";
import { PaymentPicker } from "@/components/payment";
import { Button, Dialog, Field, Input, Select, Tabs, Textarea, buttonClass, say, useSubmit } from "@/components/ui";
import { auth, problem } from "@/lib/auth";
import { actions, changedAccount } from "@/lib/store";
import { Security } from "./security";
import type { NotificationKey, User } from "@app/shared/types";

const tabs = [{ id: "profile", label: "Profile" }, { id: "security", label: "Sign-in and security" }, { id: "notifications", label: "Notifications" }, { id: "payment", label: "Payment" }, { id: "data", label: "Your data" }];
const topics: Record<NotificationKey, [string, string]> = {
  newPosts: ["New posts", "From creators you've joined"], comments: ["Replies and comments", "On your posts and comments"],
  messages: ["Messages", "When someone writes to you"], billing: ["Renewal reminders and billing tips", "Receipts and legal notices are always emailed"],
};

export function SettingsView({ initial }: { initial?: string }) {
  const [tab, setTab] = useState(tabs.some((t) => t.id === initial) ? initial! : "profile");
  return <SignedIn>{(v) => (
    <div className="wrap max-w-4xl py-10">
      <h1 className="mb-6 text-5xl">Settings</h1>
      <Tabs label="Settings sections" items={tabs} value={tab} onChange={setTab} />
      <div className="max-w-2xl py-8" key={v.id}>
        {tab === "profile" && <Profile v={v} />}
        {tab === "security" && <Security v={v} />}
        {tab === "notifications" && <Notify v={v} />}
        {tab === "payment" && <Payment v={v} />}
        {tab === "data" && <Data v={v} />}
      </div>
    </div>
  )}</SignedIn>;
}

function Profile({ v }: { v: User }) {
  const [name, setName] = useState(v.name), [email, setEmail] = useState(v.email), [bio, setBio] = useState(v.bio), [error, setError] = useState<string | null>(null);
  const [busy, submit] = useSubmit(async () => {
    if (!(await actions.updateUser({ name: name.trim(), bio: bio.trim() }))) return;
    if (email.trim().toLowerCase() === v.email.toLowerCase()) return say("Profile saved");
    const { error: e } = await auth.changeEmail({ newEmail: email.trim(), callbackURL: "/settings" });
    if (e) setError(problem(e)); else say(`Check ${v.email} for a link to confirm the change`);
  });
  return (
    <form className="space-y-5" onSubmit={submit}>
      <Field label="Name">{(p) => <Input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} {...p} />}</Field>
      <Field label="Email" error={error} hint="We'll email your current address, then the new one, before anything changes.">{(p) => <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} {...p} />}</Field>
      <Field label="About you" hint="Optional. Creators you've joined can see this.">{(p) => <Textarea rows={3} maxLength={300} value={bio} onChange={(e) => setBio(e.target.value)} {...p} />}</Field>
      <Button type="submit" disabled={busy || !name.trim()}>Save profile</Button>
    </form>
  );
}

function Notify({ v }: { v: User }) {
  const set = (k: NotificationKey, how: "email" | "site", on: boolean) => void actions.updateUser({ notify: { ...v.notify, [k]: { ...v.notify[k], [how]: on } } });
  return (
    <table className="w-full"><caption className="mb-4 text-left text-soft">Changes save straight away.</caption>
      <thead><tr className="border-b-2 border-line text-left"><th scope="col" className="py-2">Tell me about</th><th scope="col" className="w-20 text-center">Email</th><th scope="col" className="w-20 text-center">On site</th></tr></thead>
      <tbody>{(Object.keys(topics) as NotificationKey[]).map((k) => <tr key={k} className="border-b-2 border-line"><th scope="row" className="py-3 text-left">{topics[k][0]}<span className="block text-sm font-normal text-soft">{topics[k][1]}</span></th>
        {(["email", "site"] as const).map((how) => <td key={how} className="text-center"><label className="inline-grid size-11 place-items-center"><input type="checkbox" className="size-5 accent-blue" aria-label={`${topics[k][0]} ${how === "email" ? "by email" : "on the site"}`} checked={v.notify[k][how]} onChange={(e) => set(k, how, e.target.checked)} /></label></td>)}</tr>)}</tbody>
    </table>
  );
}

function Payment({ v }: { v: User }) {
  const [m, setM] = useState(v.paymentMethod), [day, setDay] = useState(v.billingDay);
  const [busy, submit] = useSubmit(async () => { if (await actions.updateUser({ paymentMethod: m, billingDay: day })) say("Payment settings saved"); });
  return (
    <form className="space-y-8" onSubmit={submit}>
      <PaymentPicker value={m} onChange={setM} />
      <Field label="Billing day" hint="All your monthly memberships are billed together on this day. In shorter months we use the last day.">{(p) => <Select className="max-w-40" value={day} onChange={(e) => setDay(+e.target.value)} {...p}>{Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</Select>}</Field>
      <Button type="submit" disabled={busy}>Save payment settings</Button>
    </form>
  );
}

function Data({ v }: { v: User }) {
  const router = useRouter();
  const [open, setOpen] = useState(false), [password, setPassword] = useState(""), [error, setError] = useState<string | null>(null);
  const [busy, submit] = useSubmit(async () => {
    try { await actions.deleteAccount(password); } catch (err) { return setError(err instanceof Error ? err.message : "That didn't work. Try again."); }
    router.push("/");
    await changedAccount();
    say("Account deleted");
  });
  return (
    <div className="space-y-10">
      <section><h2 className="text-2xl">Download your data</h2><p className="mt-1 mb-4 text-soft">Your profile, comments, messages, memberships and bills in one file.</p><a className={buttonClass("line")} href="/api/export" download>Download my data</a></section>
      <section><h2 className="text-2xl">Delete your account</h2><p className="mt-1 mb-4 text-soft">Your memberships end, and your comments and messages are removed. We keep payment records for as long as tax law requires.{v.creatorId && " Your creator page and posts are deleted too."}</p><Button look="danger" onClick={() => setOpen(true)}>Delete account</Button></section>
      <Dialog open={open} onClose={() => setOpen(false)} title="Delete your account?">
        <form className="space-y-4" onSubmit={submit}>
          <p>This can&apos;t be undone. Download your data first if you might want it.</p>
          <Field label="Your password" error={error}>{(p) => <Input type="password" required autoComplete="current-password" value={password} onChange={(e) => { setPassword(e.target.value); setError(null); }} {...p} />}</Field>
          <Button type="submit" look="danger" disabled={busy || !password}>Delete account</Button>
        </form>
      </Dialog>
    </div>
  );
}
