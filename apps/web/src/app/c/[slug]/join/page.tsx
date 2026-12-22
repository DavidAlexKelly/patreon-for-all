import type { Metadata } from "next";
import { Join } from "./view";
export const metadata: Metadata = { title: "Join", robots: { index: false } };
export default async function Page({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ tier?: string }> }) {
  return <Join slug={(await params).slug} tier={(await searchParams).tier} />;
}
