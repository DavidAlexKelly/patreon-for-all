import type { Metadata } from "next";
import { Auth } from "@/components/auth";
export const metadata: Metadata = { title: "Sign in" };
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) { const { next, error } = await searchParams; return <Auth joining={false} next={next} failed={error} />; }
