import type { Metadata } from "next";
import { Auth } from "@/components/auth";
export const metadata: Metadata = { title: "Reset password" };
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) { return <Auth mode="forgot" next={(await searchParams).next} />; }
