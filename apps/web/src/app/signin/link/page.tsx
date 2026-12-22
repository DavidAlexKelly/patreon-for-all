import type { Metadata } from "next";
import { UseLink } from "@/components/auth";
export const metadata: Metadata = { title: "Sign in", referrer: "no-referrer", robots: { index: false } };
export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string; next?: string }> }) { const { token, next } = await searchParams; return <UseLink token={token ?? ""} next={next} />; }
