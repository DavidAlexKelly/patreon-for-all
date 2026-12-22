import type { Metadata } from "next";
import { CreatorSettings } from "./view";
export const metadata: Metadata = { title: "Creator settings" };
export default function Page() { return <CreatorSettings />; }
