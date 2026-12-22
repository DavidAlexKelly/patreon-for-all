import type { Metadata } from "next";
import { SettingsView } from "./view";
export const metadata: Metadata = { title: "Settings" };
export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) { return <SettingsView initial={(await searchParams).tab} />; }
