import type { Metadata } from "next";
import { SettingsView } from "./view";
export const metadata: Metadata = { title: "Settings" };
export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string; error?: string }> }) { const { tab, error } = await searchParams; return <SettingsView initial={tab} failed={error} />; }
