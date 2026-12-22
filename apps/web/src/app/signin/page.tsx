import type { Metadata } from "next";
import { Auth } from "@/components/auth";
export const metadata: Metadata = { title: "Sign in" };
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) { return <Auth mode="signin" next={(await searchParams).next} />; }
