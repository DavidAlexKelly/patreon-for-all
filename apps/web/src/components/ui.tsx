"use client";

import { X } from "lucide-react";
import Link from "next/link";
import {
  type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes,
  useEffect, useId, useRef, useState, useSyncExternalStore,
} from "react";
import { cx } from "@/lib/cx";
import { currentToast, onToast, say } from "@/lib/toast";

export { cx };

type Look = "main" | "line" | "quiet" | "danger";
const looks: Record<Look, string> = {
  main: "bg-blue text-white hover:bg-deep",
  line: "border-2 border-blue text-blue hover:bg-wash",
  quiet: "text-blue hover:bg-wash",
  danger: "bg-danger text-white hover:brightness-90",
};
export const buttonClass = (look: Look = "main", small = false) =>
  cx(
    "inline-flex items-center justify-center gap-2 rounded-ctl font-bold whitespace-nowrap transition-colors disabled:opacity-50",
    small ? "min-h-10 px-3 text-sm" : "min-h-11 px-5",
    looks[look],
  );

export function Button({ look, small, className, type = "button", ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { look?: Look; small?: boolean }) {
  return <button type={type} className={cx(buttonClass(look, small), className)} {...p} />;
}
export function ButtonLink({ href, look, small, className, children }: { href: string; look?: Look; small?: boolean; className?: string; children: ReactNode }) {
  return <Link href={href} className={cx(buttonClass(look, small), className)}>{children}</Link>;
}
export function IconButton({ label, className, type = "button", ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type={type} aria-label={label} title={label} className={cx("inline-grid size-11 shrink-0 place-items-center rounded-ctl text-blue transition-colors hover:bg-wash disabled:opacity-30", className)} {...p} />;
}

export const inputClass = "w-full min-h-11 rounded-ctl border-2 border-line bg-white px-3 py-2 text-ink placeholder:text-soft focus:border-blue focus:outline-none aria-invalid:border-danger";

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: (p: { id: string; "aria-describedby"?: string; "aria-invalid"?: boolean }) => ReactNode }) {
  const id = useId();
  const note = error || hint;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-bold">{label}</label>
      {children({ id, "aria-describedby": note ? `${id}-note` : undefined, "aria-invalid": error ? true : undefined })}
      {note && <p id={`${id}-note`} role={error ? "alert" : undefined} className={cx("mt-1.5 text-sm", error ? "font-bold text-danger" : "text-soft")}>{note}</p>}
    </div>
  );
}
export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input className={cx(inputClass, className)} {...p} />;
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea className={cx(inputClass, className)} {...p} />;
export const Select = ({ className, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => <select className={cx(inputClass, "pr-8", className)} {...p} />;

export function Check({ label, hint, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode; hint?: ReactNode }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
      <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-blue" {...p} />
      <span>{label}{hint && <span className="block text-sm text-soft">{hint}</span>}</span>
    </label>
  );
}

export function Choice({ label, detail, aside, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode; detail?: ReactNode; aside?: ReactNode }) {
  return (
    <label className="flex min-h-14 cursor-pointer items-center gap-3 rounded-ctl border-2 border-line p-3 transition-colors hover:border-blue has-checked:border-blue has-checked:bg-wash has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-blue">
      <input type="radio" className="size-5 shrink-0 accent-blue" {...p} />
      <span className="min-w-0 flex-1"><span className="font-bold">{label}</span>{detail && <span className="block text-sm text-soft">{detail}</span>}</span>
      {aside && <span className="shrink-0 text-right font-bold">{aside}</span>}
    </label>
  );
}

const tones = { blue: "bg-wash text-deep", pink: "bg-blush text-ink", yellow: "bg-butter text-ink", danger: "bg-danger text-white" };
export const Tag = ({ tone = "blue", children }: { tone?: keyof typeof tones; children: ReactNode }) => (
  <span className={cx("inline-flex items-center gap-1 rounded px-2 py-0.5 text-sm whitespace-nowrap", tones[tone])}>{children}</span>
);

export function Dialog({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} aria-labelledby={id} onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}
      className={cx("w-[calc(100%-2rem)] rounded-xl bg-white p-0", wide ? "max-w-2xl" : "max-w-md")}>
      {open && (
        <div className="p-6">
          <div className="mb-4 flex items-start justify-between gap-4">
            <h2 id={id} className="pt-1.5 text-2xl">{title}</h2>
            <IconButton label="Close" onClick={onClose} className="-mt-1 -mr-2"><X /></IconButton>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

/** A button that can't be pressed again until its work finishes. */
export function BusyButton({ onClick, disabled, children, ...p }: Omit<Parameters<typeof Button>[0], "onClick"> & { onClick: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  return <Button {...p} disabled={disabled || busy} aria-busy={busy} onClick={() => { setBusy(true); void onClick().finally(() => setBusy(false)); }}>{children}</Button>;
}
/** Runs a form's work once at a time. Returns whether it's working and a submit handler. */
export function useSubmit(work: () => Promise<unknown>) {
  const [busy, setBusy] = useState(false);
  return [busy, (e: { preventDefault: () => void; stopPropagation: () => void }) => { e.preventDefault(); e.stopPropagation(); if (busy) return; setBusy(true); void work().finally(() => setBusy(false)); }] as const;
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-xl border-2 border-dashed border-line px-6 py-12 text-center">
      <h2 className="text-xl">{title}</h2>
      {children && <p className="mx-auto mt-2 max-w-md text-soft">{children}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Tabs({ items, value, onChange, label }: { items: { id: string; label: string }[]; value: string; onChange: (id: string) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex gap-1 overflow-x-auto border-b-2 border-line">
      {items.map((t) => (
        <button key={t.id} type="button" aria-pressed={value === t.id} onClick={() => onChange(t.id)}
          className={cx("-mb-0.5 min-h-11 border-b-4 px-4 font-bold whitespace-nowrap", value === t.id ? "border-blue text-blue" : "border-transparent text-soft hover:text-ink")}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export { say };
const quiet = { text: "", n: 0 };
export function Toaster() {
  const t = useSyncExternalStore(onToast, currentToast, () => quiet);
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex justify-center px-4 md:bottom-6">
      {t.text && <p key={t.n} className="rounded-ctl bg-ink px-5 py-3 font-bold text-white">{t.text}</p>}
    </div>
  );
}
