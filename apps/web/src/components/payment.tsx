"use client";

import type { StripeElements } from "@stripe/stripe-js";
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";
import { getStripe } from "@/lib/pay";
import { useStore } from "@/lib/store";
import type { PaymentMethod, User } from "@app/shared/types";
import { Choice } from "./ui";

export const methodName: Record<PaymentMethod, string> = { card: "Card", wallet: "Apple Pay or Google Pay", debit: "Direct Debit" };

/** The pretend payment choices, used until Stripe is connected. */
export function PaymentPicker({ value, onChange }: { value: PaymentMethod; onChange: (m: PaymentMethod) => void }) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-3 font-display text-2xl font-bold">How you&apos;ll pay</legend>
      <Choice name="method" label="Apple Pay or Google Pay" detail="Approve on your phone or computer" checked={value === "wallet"} onChange={() => onChange("wallet")} />
      <Choice name="method" label="Card" detail="Test card ending 4242" checked={value === "card"} onChange={() => onChange("card")} />
      <Choice name="method" label="Direct Debit" detail="From a UK bank account. Usually costs creators less." checked={value === "debit"} onChange={() => onChange("debit")} />
      <p className="rounded-ctl bg-butter p-3 text-sm">Test mode. No money moves. Stripe&apos;s secure payment form will go here.</p>
    </fieldset>
  );
}

export interface PayForm {
  /** Checks the form and swaps the details for a one-use token. Nothing when the saved card is being used. */
  token: () => Promise<string | undefined>;
}

const look = {
  theme: "stripe" as const,
  variables: { colorPrimary: "#2b3fb8", colorText: "#141b4d", colorDanger: "#ad1038", borderRadius: "10px", fontFamily: "Verdana, system-ui, sans-serif", fontSizeBase: "17px", spacingUnit: "5px" },
};

/** Stripe's own form, in a frame from Stripe. Card details go straight to them and never touch our code. */
export function StripeForm({ pence, ref }: { /** Leave out to save a card without paying. */ pence?: number; ref: Ref<PayForm> }) {
  const { stripeKey } = useStore(), box = useRef<HTMLDivElement>(null), elements = useRef<StripeElements | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading"), first = useRef(pence);
  useEffect(() => {
    let gone = false, made: StripeElements | null = null;
    void getStripe(stripeKey!).then((stripe) => {
      if (gone || !box.current) return;
      const shared = { currency: "gbp", setupFutureUsage: "off_session" as const, allowedPaymentMethodTypes: ["card"], appearance: look };
      made = first.current === undefined ? stripe.elements({ mode: "setup", ...shared }) : stripe.elements({ mode: "payment", amount: first.current, ...shared });
      const form = made.create("payment", { layout: "accordion", paymentMethodOrder: ["apple_pay", "google_pay", "card"] });
      form.on("ready", () => { if (!gone) setState("ready"); });
      form.on("loaderror", () => { if (!gone) setState("failed"); });
      form.mount(box.current);
      elements.current = made;
    }).catch(() => { if (!gone) setState("failed"); });
    return () => { gone = true; made?.getElement("payment")?.destroy(); elements.current = null; };
  }, [stripeKey]);
  // Apple Pay and Google Pay show the amount, so it has to follow the choices on the page.
  useEffect(() => { first.current = pence; if (pence !== undefined) elements.current?.update({ amount: pence }); }, [pence]);
  useImperativeHandle(ref, () => ({
    async token() {
      const stripe = await getStripe(stripeKey!).catch(() => null), e = elements.current;
      if (!stripe || !e) throw new Error("The payment form hasn't loaded. Reload the page and try again.");
      const { error } = await e.submit();
      if (error) throw new Error(error.message ?? "Check your card details.");
      const made = await stripe.createConfirmationToken({ elements: e, params: { return_url: location.href } });
      if (made.error) throw new Error(made.error.message ?? "Check your card details.");
      return made.confirmationToken.id;
    },
  }), [stripeKey]);
  return (
    <div>
      {state === "failed" ? <p role="alert" className="rounded-ctl border-2 border-danger p-3 font-bold text-danger">The payment form didn&apos;t load. Check your connection, and any ad blocker, then reload the page.</p>
        : <div ref={box} className={state === "loading" ? "min-h-48 rounded-ctl bg-wash" : ""} aria-busy={state === "loading"} />}
      {stripeKey!.startsWith("pk_test_") && <p className="mt-3 rounded-ctl bg-butter p-3 text-sm">Test mode. No money moves. Use card 4242 4242 4242 4242 with any future date and any three digits.</p>}
    </div>
  );
}

/** Pay with the saved card, or enter another. */
export function StripePicker({ viewer, pence, ref }: { viewer: User; pence: number; ref: Ref<PayForm> }) {
  const [other, setOther] = useState(!viewer.methodLabel), form = useRef<PayForm>(null);
  useImperativeHandle(ref, () => ({ token: async () => (other ? form.current?.token() : undefined) }), [other]);
  return (
    <fieldset className="space-y-2">
      <legend className="mb-3 font-display text-2xl font-bold">How you&apos;ll pay</legend>
      {viewer.methodLabel && <>
        <Choice name="method" label={viewer.methodLabel} detail="Your saved card" checked={!other} onChange={() => setOther(false)} />
        <Choice name="method" label="Pay another way" detail="This replaces your saved card for all your memberships" checked={other} onChange={() => setOther(true)} />
      </>}
      {other && <StripeForm ref={form} pence={pence} />}
    </fieldset>
  );
}
