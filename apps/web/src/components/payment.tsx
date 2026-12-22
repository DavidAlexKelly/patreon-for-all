"use client";
import { Choice } from "./ui";
import type { PaymentMethod } from "@/lib/types";

export const methodName: Record<PaymentMethod, string> = { card: "Card ending 4242", wallet: "Apple Pay or Google Pay", debit: "Direct Debit, account ending 6789" };

/** Stripe's own payment form replaces this. Card details must never touch our code. */
export function PaymentPicker({ value, onChange }: { value: PaymentMethod; onChange: (m: PaymentMethod) => void }) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-3 font-display text-2xl font-bold">How you&apos;ll pay</legend>
      <Choice name="method" label="Direct Debit" detail="From a UK bank account. Usually costs creators less." checked={value === "debit"} onChange={() => onChange("debit")} />
      <Choice name="method" label="Card" detail="Test card ending 4242" checked={value === "card"} onChange={() => onChange("card")} />
      <Choice name="method" label="Apple Pay or Google Pay" detail="Approve on your phone or computer" checked={value === "wallet"} onChange={() => onChange("wallet")} />
      <p className="rounded-ctl bg-butter p-3 text-sm">Demo only. Stripe&apos;s secure payment form will go here, so there&apos;s nothing to type.</p>
    </fieldset>
  );
}
