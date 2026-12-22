import type { Metadata } from "next";
import { Messages } from "./view";
export const metadata: Metadata = { title: "Messages" };
export default async function Page({ searchParams }: { searchParams: Promise<{ t?: string }> }) { return <Messages thread={(await searchParams).t} />; }
