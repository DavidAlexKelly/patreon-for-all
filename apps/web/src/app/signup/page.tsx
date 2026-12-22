import type { Metadata } from "next";
import { Auth } from "@/components/auth";
export const metadata: Metadata = { title: "Create account" };
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) { return <Auth mode="signup" next={(await searchParams).next} />; }
