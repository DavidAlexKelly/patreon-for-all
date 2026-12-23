import type { Metadata } from "next";
import { Ask } from "./view";
export const metadata: Metadata = { title: "Ask for a commission", robots: { index: false } };
export default async function Page({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ offer?: string }> }) { return <Ask slug={(await params).slug} offer={(await searchParams).offer} />; }
