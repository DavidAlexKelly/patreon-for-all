import type { Interval } from "./types";

const gbp = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
const gbpWhole = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP", maximumFractionDigits: 0 });
const opts = { timeZone: "UTC" } as const;
const day = new Intl.DateTimeFormat("en-GB", { ...opts, day: "numeric", month: "long", year: "numeric" });
const short = new Intl.DateTimeFormat("en-GB", { ...opts, day: "numeric", month: "short" });
const month = new Intl.DateTimeFormat("en-GB", { ...opts, month: "long", year: "numeric" });
const time = new Intl.DateTimeFormat("en-GB", { ...opts, hour: "2-digit", minute: "2-digit" });

/** £5, or £5.50 when there are pence to show. */
export const money = (pence: number) => (pence % 100 === 0 ? gbpWhole : gbp).format(pence / 100);
export const moneyExact = (pence: number) => gbp.format(pence / 100);
export const fullDate = (d: string | Date) => day.format(new Date(d));
export const shortDate = (d: string | Date) => short.format(new Date(d));
export const monthName = (d: string | Date) => month.format(new Date(d));
export const dateTime = (d: string | Date) => `${short.format(new Date(d))}, ${time.format(new Date(d))}`;

export const per: Record<Interval, string> = { month: "a month", quarter: "every 3 months", year: "a year" };
export const intervalName: Record<Interval, string> = { month: "Monthly", quarter: "Every 3 months", year: "Yearly" };

export function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < 2) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

export function slugify(s: string) {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

/** Only web links are allowed through, so a saved link can't run script. */
export function safeUrl(url: string) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" || u.protocol === "mailto:" ? u.href : null;
  } catch {
    return null;
  }
}
