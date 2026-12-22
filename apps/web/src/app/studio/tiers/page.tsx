import type { Metadata } from "next";
import { Tiers } from "./view";
export const metadata: Metadata = { title: "Tiers" };
export default function Page() { return <Tiers />; }
