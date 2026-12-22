import type { Metadata } from "next";
import { Overview } from "./view";
export const metadata: Metadata = { title: "Studio" };
export default function Page() { return <Overview />; }
