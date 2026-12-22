"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { SignedIn } from "@/components/guard";
import { PaymentPicker } from "@/components/payment";
import { Button, Check, Dialog, Field, Input, Select, Tabs, Textarea, say } from "@/components/ui";
import { download } from "@/lib/csv";
import { actions, getState } from "@/lib/store";
import type { NotificationKey, User } from "@/lib/types";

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
  const [name, setName] = useState(v.name), [email, setEmail] = useState(v.email), [bio, setBio] = useState(v.bio);
  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); actions.updateUser({ name: name.trim(), email: email.trim(), bio: bio.trim() }); say("Profile saved"); }}>
      <Field label="Name">{(p) => <Input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} {...p} />}</Field>
      <Field label="Email" hint="We'll ask you to confirm a new address before it's used.">{(p) => <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} {...p} />}</Field>
      <Field label="About you" hint="Optional. Creators you've joined can see this.">{(p) => <Textarea rows={3} maxLength={300} value={bio} onChange={(e) => setBio(e.target.value)} {...p} />}</Field>
      <Button type="submit" disabled={!name.trim()}>Save profile</Button>
    </form>
  );
}

function Security({ v }: { v: User }) {
  const [sessions, setSessions] = useState(["Phone, London"]);
  const needs2fa = v.role !== "fan";
  return (
    <div className="space-y-10">
      <section><h2 className="text-2xl">Passkeys</h2><p className="mt-1 text-soft">Sign in with your fingerprint, face or screen lock.</p>
        <ul className="my-3 divide-y-2 divide-line">{v.passkeys.map((k) => <li key={k} className="flex items-center justify-between py-2">{k}<Button small look="quiet" onClick={() => { actions.updateUser({ passkeys: v.passkeys.filter((x) => x !== k) }); say("Passkey removed"); }}>Remove</Button></li>)}</ul>
        <Button look="line" onClick={() => { actions.updateUser({ passkeys: [...v.passkeys, `Passkey ${v.passkeys.length + 1}`] }); say("Passkey added"); }}>Add a passkey</Button></section>
      <section><h2 className="text-2xl">Two-step sign-in</h2><p className="mt-1 text-soft">{needs2fa ? "Creators and staff must keep this on, because their accounts handle money or personal data." : "Ask for a code from your authenticator app when you sign in with a password."}</p>
        <Check label="Use two-step sign-in" checked={v.twoFactor} disabled={needs2fa && v.twoFactor} onChange={(e) => { actions.updateUser({ twoFactor: e.target.checked }); say(e.target.checked ? "Two-step sign-in is on" : "Two-step sign-in is off"); }} /></section>
      <section><h2 className="text-2xl">Where you&apos;re signed in</h2><ul className="mt-3 divide-y-2 divide-line"><li className="py-3">This browser</li>{sessions.map((x) => <li key={x} className="flex items-center justify-between py-2">{x}<Button small look="quiet" onClick={() => { setSessions([]); say("Signed out on that device"); }}>Sign out</Button></li>)}</ul></section>
    </div>
  );
}

function Notify({ v }: { v: User }) {
  const set = (k: NotificationKey, how: "email" | "push", on: boolean) => actions.updateUser({ notify: { ...v.notify, [k]: { ...v.notify[k], [how]: on } } });
  return (
    <table className="w-full"><caption className="mb-4 text-left text-soft">Changes save straight away.</caption>
      <thead><tr className="border-b-2 border-line text-left"><th scope="col" className="py-2">Tell me about</th><th scope="col" className="w-20 text-center">Email</th><th scope="col" className="w-20 text-center">Push</th></tr></thead>
      <tbody>{(Object.keys(topics) as NotificationKey[]).map((k) => <tr key={k} className="border-b-2 border-line"><th scope="row" className="py-3 text-left">{topics[k][0]}<span className="block text-sm font-normal text-soft">{topics[k][1]}</span></th>
        {(["email", "push"] as const).map((how) => <td key={how} className="text-center"><label className="inline-grid size-11 place-items-center"><input type="checkbox" className="size-5 accent-blue" aria-label={`${topics[k][0]} by ${how}`} checked={v.notify[k][how]} onChange={(e) => set(k, how, e.target.checked)} /></label></td>)}</tr>)}</tbody>
    </table>
  );
}

function Payment({ v }: { v: User }) {
  const [m, setM] = useState(v.paymentMethod), [day, setDay] = useState(v.billingDay);
  return (
    <form className="space-y-8" onSubmit={(e) => { e.preventDefault(); actions.updateUser({ paymentMethod: m, billingDay: day }); say("Payment settings saved"); }}>
      <PaymentPicker value={m} onChange={setM} />
      <Field label="Billing day" hint="All your monthly memberships are billed together on this day. In shorter months we use the last day.">{(p) => <Select className="max-w-40" value={day} onChange={(e) => setDay(+e.target.value)} {...p}>{Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</Select>}</Field>
      <Button type="submit">Save payment settings</Button>
    </form>
  );
}

function Data({ v }: { v: User }) {
  const router = useRouter();
  const [open, setOpen] = useState(false), [typed, setTyped] = useState("");
  const save = () => {
    const s = getState();
    const own = { profile: v, comments: s.comments.filter((c) => c.userId === v.id), memberships: s.memberships.filter((m) => m.userId === v.id), bills: s.bills.filter((b) => b.userId === v.id), messages: s.threads.flatMap((t) => t.messages.filter((m) => m.from === v.id)), posts: s.posts.filter((p) => p.creatorId === v.creatorId) };
    download("my-data.json", JSON.stringify(own, null, 2), "application/json");
    say("Data downloaded");
  };
  return (
    <div className="space-y-10">
      <section><h2 className="text-2xl">Download your data</h2><p className="mt-1 mb-4 text-soft">Your profile, comments, messages, memberships and bills in one file.</p><Button look="line" onClick={save}>Download my data</Button></section>
      <section><h2 className="text-2xl">Delete your account</h2><p className="mt-1 mb-4 text-soft">Your memberships end and your comments and messages are removed. We keep payment records for as long as tax law requires.{v.creatorId && " Your creator page and posts are deleted too."}</p><Button look="danger" onClick={() => setOpen(true)}>Delete account</Button></section>
      <Dialog open={open} onClose={() => setOpen(false)} title="Delete your account?">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); actions.deleteAccount(); router.push("/"); say("Account deleted"); }}>
          <p>This can&apos;t be undone. Download your data first if you might want it.</p>
          <Field label="Type DELETE to confirm">{(p) => <Input autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} {...p} />}</Field>
          <Button type="submit" look="danger" disabled={typed !== "DELETE"}>Delete account</Button>
        </form>
      </Dialog>
    </div>
  );
}
