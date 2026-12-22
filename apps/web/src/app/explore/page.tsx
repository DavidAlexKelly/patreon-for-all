import type { Metadata } from "next";
import { publicSlice } from "@/lib/server";
import { Give } from "@/lib/store";
import { Explore } from "./view";

export const metadata: Metadata = { title: "Explore creators" };
export const dynamic = "force-dynamic";
export default async function Page() { return <Give of="explore" slice={await publicSlice("explore")}><Explore /></Give>; }
